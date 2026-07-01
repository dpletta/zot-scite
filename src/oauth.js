/*
 * OAuthManager — OAuth 2.1 PKCE flow for Scite.
 *
 * Scite uses OAuth 2.1 with PKCE (no client secret). The flow:
 *   1. Register a dynamic client via /mcp/oauth/register
 *   2. Generate code_verifier + code_challenge (S256)
 *   3. Open browser to /mcp/oauth/authorize with client_id, code_challenge, redirect_uri
 *   4. Start a tiny local HTTP server to capture the redirect callback
 *   5. Exchange the authorization code for access_token + refresh_token at /mcp/oauth/token
 *   6. Store tokens in Zotero preferences
 *   7. Refresh when expired
 */

/* global Components, Services, Zotero, XPCOMUtils */

var OAuthManager = (function () {
  const OAUTH_ISSUER = "https://api.scite.ai";
  const REGISTER_URL = OAUTH_ISSUER + "/mcp/oauth/register";
  const AUTHORIZE_URL = OAUTH_ISSUER + "/mcp/oauth/authorize";
  const TOKEN_URL = OAUTH_ISSUER + "/mcp/oauth/token";
  const REDIRECT_PORT = 17345;
  const REDIRECT_URI = `http://localhost:${REDIRECT_PORT}/callback`;
  const SCOPE = "mcp";
  const PREF_TOKEN = "extensions.zotero.zot-scite.apiToken";
  const PREF_REFRESH = "extensions.zotero.zot-scite.refreshToken";
  const PREF_EXPIRES = "extensions.zotero.zot-scite.tokenExpiry";
  const PREF_CLIENT_ID = "extensions.zotero.zot-scite.clientId";

  // -- crypto helpers -----------------------------------------

  function _base64UrlEncode(bytes) {
    // bytes is a Uint8Array
    let s = "";
    for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
    return btoa(s)
      .replace(/\+/g, "-")
      .replace(/\//g, "_")
      .replace(/=+$/, "");
  }

  function _randomBytes(n) {
    const arr = new Uint8Array(n);
    crypto.getRandomValues(arr);
    return arr;
  }

  async function _sha256(data) {
    const enc = new TextEncoder();
    const buf = await crypto.subtle.digest("SHA-256", enc.encode(data));
    return new Uint8Array(buf);
  }

  function _generateVerifier() {
    return _base64UrlEncode(_randomBytes(32));
  }

  async function _generateChallenge(verifier) {
    const hash = await _sha256(verifier);
    return _base64UrlEncode(hash);
  }

  // -- token storage ------------------------------------------

  function _getPref(key) {
    return Zotero.Prefs.get(key);
  }
  function _setPref(key, val) {
    Zotero.Prefs.set(key, val);
  }

  function isLoggedIn() {
    return !!_getPref(PREF_TOKEN);
  }

  function getToken() {
    const expiry = _getPref(PREF_EXPIRES);
    if (expiry && Date.now() > expiry) {
      // try refresh
      return _refreshToken();
    }
    return Promise.resolve(_getPref(PREF_TOKEN));
  }

  function logout() {
    _setPref(PREF_TOKEN, "");
    _setPref(PREF_REFRESH, "");
    _setPref(PREF_EXPIRES, 0);
    _setPref(PREF_CLIENT_ID, "");
  }

  // -- dynamic client registration ----------------------------

  async function _registerClient() {
    const body = {
      client_name: "zot-scite Zotero Plugin",
      redirect_uris: [REDIRECT_URI],
      token_endpoint_auth_method: "none",
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
    };

    const resp = await fetch(REGISTER_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (!resp.ok) {
      const txt = await resp.text();
      throw new Error(`Client registration failed: ${resp.status} ${txt}`);
    }
    const data = await resp.json();
    return data.client_id;
  }

  // -- local callback server ----------------------------------

  function _startCallbackServer(expectedState) {
    return new Promise((resolve, reject) => {
      const server = Components.classes[
        "@mozilla.org/network/server-socket;1"
      ].createInstance(Components.interfaces.nsIServerSocket);

      let resolved = false;

      server.init(REDIRECT_PORT, false, -1);

      server.asyncListen({
        onSocketAccepted(sock, transport) {
          const inStream = transport.openInputStream(0, 0, 0);
          const outStream = transport.openOutputStream(0, 0, 0);

          const reader = Components.classes[
            "@mozilla.org/binaryinputstream;1"
          ].createInstance(Components.interfaces.nsIBinaryInputStream);
          reader.setInputStream(inStream);

          // Read the request (we just need the first line / headers)
          let requestLine = "";
          try {
            const available = reader.available();
            if (available > 0) {
              const bytes = reader.readByteArray(Math.min(available, 4096));
              requestLine = bytes.map((b) => String.fromCharCode(b)).join("");
            }
          } catch (e) {
            // ignore read errors
          }

          // Parse the URL from the request
          const urlMatch = requestLine.match(/GET\s+(\S+)/);
          let responseHtml = "<html><body><h2>Login complete.</h2><p>You can close this tab.</p></body></html>";
          let code = null;
          let error = null;

          if (urlMatch) {
            const url = new URL("http://localhost" + urlMatch[1]);
            code = url.searchParams.get("code");
            error = url.searchParams.get("error");
            const state = url.searchParams.get("state");

            if (error) {
              responseHtml = `<html><body><h2>Login failed</h2><p>${error}</p></body></html>`;
            } else if (state !== expectedState) {
              error = "state_mismatch";
              responseHtml = `<html><body><h2>Login failed</h2><p>State mismatch.</p></body></html>`;
            }
          }

          // Write HTTP response
          const response = `HTTP/1.1 200 OK\r\nContent-Type: text/html\r\nContent-Length: ${responseHtml.length}\r\nConnection: close\r\n\r\n${responseHtml}`;
          outStream.write(response, response.length);
          outStream.flush();
          outStream.close();
          inStream.close();
          server.close();

          if (resolved) return;

          if (error) {
            resolved = true;
            reject(new Error(`OAuth error: ${error}`));
          } else if (code) {
            resolved = true;
            resolve(code);
          } else {
            resolved = true;
            reject(new Error("No code in callback"));
          }
        },

        onStopListening(sock, status) {
          if (!resolved) {
            resolved = true;
            reject(new Error("Server stopped before callback received"));
          }
        },
      });

      // Timeout after 120 seconds
      setTimeout(() => {
        if (!resolved) {
          resolved = true;
          try { server.close(); } catch (e) {}
          reject(new Error("OAuth timed out waiting for callback"));
        }
      }, 120000);
    });
  }

  // -- main login flow ----------------------------------------

  async function login() {
    // 1. Register (or reuse) client
    let clientId = _getPref(PREF_CLIENT_ID);
    if (!clientId) {
      clientId = await _registerClient();
      _setPref(PREF_CLIENT_ID, clientId);
    }

    // 2. Generate PKCE
    const verifier = _generateVerifier();
    const challenge = await _generateChallenge(verifier);
    const state = _base64UrlEncode(_randomBytes(16));

    // Store verifier for the token exchange
    _setPref("extensions.zotero.zot-scite.pkceVerifier", verifier);
    _setPref("extensions.zotero.zot-scite.oauthState", state);

    // 3. Build the authorization URL and open in browser
    const authUrl =
      AUTHORIZE_URL +
      "?" +
      new URLSearchParams({
        client_id: clientId,
        redirect_uri: REDIRECT_URI,
        response_type: "code",
        code_challenge: challenge,
        code_challenge_method: "S256",
        scope: SCOPE,
        state: state,
      }).toString();

    // 4. Start local callback server
    const codePromise = _startCallbackServer(state);

    // 5. Open the auth URL in the default browser
    Zotero.launchURL(authUrl);

    // 6. Wait for callback
    const code = await codePromise;

    // 7. Exchange code for tokens
    const tokenResp = await fetch(TOKEN_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code: code,
        client_id: clientId,
        redirect_uri: REDIRECT_URI,
        code_verifier: verifier,
      }).toString(),
    });

    if (!tokenResp.ok) {
      const txt = await tokenResp.text();
      throw new Error(`Token exchange failed: ${tokenResp.status} ${txt}`);
    }

    const tokenData = await tokenResp.json();

    _setPref(PREF_TOKEN, tokenData.access_token);
    if (tokenData.refresh_token) {
      _setPref(PREF_REFRESH, tokenData.refresh_token);
    }
    // expire_in is in seconds; store absolute timestamp
    const expiresAt = Date.now() + (tokenData.expires_in || 7200) * 1000;
    _setPref(PREF_EXPIRES, expiresAt);

    // Clear PKCE state
    _setPref("extensions.zotero.zot-scite.pkceVerifier", "");
    _setPref("extensions.zotero.zot-scite.oauthState", "");

    return tokenData.access_token;
  }

  // -- token refresh ------------------------------------------

  async function _refreshToken() {
    const refreshToken = _getPref(PREF_REFRESH);
    if (!refreshToken) {
      // No refresh token — user must login again
      return null;
    }

    const clientId = _getPref(PREF_CLIENT_ID);

    const resp = await fetch(TOKEN_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "refresh_token",
        refresh_token: refreshToken,
        client_id: clientId,
      }).toString(),
    });

    if (!resp.ok) {
      // Refresh failed — clear tokens
      logout();
      return null;
    }

    const data = await resp.json();
    _setPref(PREF_TOKEN, data.access_token);
    if (data.refresh_token) {
      _setPref(PREF_REFRESH, data.refresh_token);
    }
    const expiresAt = Date.now() + (data.expires_in || 7200) * 1000;
    _setPref(PREF_EXPIRES, expiresAt);

    return data.access_token;
  }

  return { login, logout, isLoggedIn, getToken };
})();