/*
 * SciteClient — Scite API wrapper.
 *
 * Strategy for fetching metadata for a Zotero item:
 *   1. If item has a DOI, look up /papers/{doi} directly (uncapped, no auth).
 *   2. If no DOI or DOI lookup fails, try /api_partner/search with the title
 *      (requires auth token).
 *   3. Return a normalized metadata object or null.
 */

/* global Zotero */

var SciteClient = (function () {
  const BASE = "https://api.scite.ai";

  // -- helpers ------------------------------------------------

  function _cleanDOI(doi) {
    if (!doi) return null;
    // Strip URL prefix, whitespace, lowercase
    let d = doi.trim().toLowerCase();
    d = d.replace(/^https?:\/\/(dx\.)?doi\.org\//, "");
    d = d.replace(/^doi:\s*/, "");
    return d || null;
  }

  function _buildHeaders(token) {
    const h = { Accept: "application/json" };
    if (token) h["Authorization"] = "Bearer " + token;
    return h;
  }

  // -- papers endpoint (no auth needed) -----------------------

  async function _fetchByDOI(doi) {
    const d = _cleanDOI(doi);
    if (!d) return null;

    const url = `${BASE}/papers/${encodeURIComponent(d)}`;
    Zotero.debug(`[zot-scite] fetching ${url}`);

    const resp = await fetch(url, { headers: _buildHeaders(null), timeout: 15000 });
    if (resp.status === 404) return null;
    if (!resp.ok) {
      const txt = await resp.text();
      throw new Error(`Scite papers/${doi}: ${resp.status} ${txt}`);
    }
    return resp.json();
  }

  // -- search endpoint (auth required) ------------------------

  async function _searchByTitle(title, token) {
    if (!title) return null;
    if (!token) {
      Zotero.debug("[zot-scite] no auth token for search; skipping title search");
      return null;
    }

    const url = `${BASE}/api_partner/search`;
    const params = new URLSearchParams({
      term: title,
      mode: "papers",
      limit: "1",
      format: "json",
    });

    Zotero.debug(`[zot-scite] searching: ${title}`);

    const resp = await fetch(`${url}?${params}`, {
      headers: _buildHeaders(token),
      timeout: 15000,
    });

    if (resp.status === 401) {
      Zotero.debug("[zot-scite] search returned 401 — token may be expired");
      return null;
    }
    if (!resp.ok) {
      Zotero.debug(`[zot-scite] search failed: ${resp.status}`);
      return null;
    }

    const data = await resp.json();
    const hits = data.hits || [];
    if (!hits.length) return null;

    // Return the first hit — it should be the most relevant
    return _normalizeSearchHit(hits[0]);
  }

  function _normalizeSearchHit(hit) {
    // Search hits have a slightly different shape than /papers responses
    return {
      doi: hit.doi || null,
      title: hit.title || null,
      abstract: hit.abstract || null,
      authors: (hit.authors || []).map((a) => ({
        family: a.family || "",
        given: a.given || "",
      })),
      year: hit.year || null,
      journal: hit.journal || hit.shortJournal || null,
      shortJournal: hit.shortJournal || null,
      publisher: hit.publisher || null,
      volume: hit.volume || null,
      issue: hit.issue || null,
      pages: hit.page || null,
      issns: hit.issns || [],
      type: hit.type || null,
      keywords: hit.keywords || [],
      _source: "search",
    };
  }

  // -- main entry point ---------------------------------------

  async function fetchMetadataForItem(item, oauthManager) {
    const doi = item.getField("DOI");

    // Try DOI first
    if (doi) {
      try {
        const data = await _fetchByDOI(doi);
        if (data) {
          data._source = "papers";
          return data;
        }
      } catch (e) {
        Zotero.debug(`[zot-scite] DOI lookup failed: ${e}`);
      }
    }

    // Fall back to title search (requires auth)
    const title = item.getField("title");
    if (title) {
      let token = null;
      if (oauthManager && oauthManager.isLoggedIn()) {
        token = await oauthManager.getToken();
      }

      if (token) {
        try {
          return await _searchByTitle(title, token);
        } catch (e) {
          Zotero.debug(`[zot-scite] title search failed: ${e}`);
        }
      } else {
        Zotero.debug("[zot-scite] not logged in; skipping title search");
      }
    }

    return null;
  }

  return { fetchMetadataForItem, fetchByDOI: _fetchByDOI, searchByTitle: _searchByTitle };
})();