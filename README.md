# zot-scite — Scite Metadata Fetcher for Zotero

A Zotero 7 plugin that fetches authoritative metadata from [Scite.ai](https://scite.ai) and merges it into your Zotero library items. Scite's metadata is sourced directly from publishers and is typically more accurate than AI-imported metadata.

## Features

- **Single-item fetch**: Right-click any citation in your Zotero library → "Fetch Scite Metadata"
- **Batch fetch**: Select multiple items → right-click → "Fetch Scite Metadata (Batch)"
- **Smart lookup**: If the item has a DOI, uses Scite's uncapped `/papers/{doi}` endpoint (no login needed). Falls back to title-based search when no DOI is present (requires OAuth login).
- **Conflict resolution**: When Scite data differs from your existing metadata, a dialog shows field-by-field differences with checkboxes — you choose which fields to overwrite.
- **OAuth 2.1 with PKCE**: Log in with your Scite premium account for title-based search and higher rate limits.
- **Auto-overwrite mode**: For batch operations, optionally skip the conflict dialog and accept all Scite values silently.

## Installation

### From .xpi (recommended)

1. Download `zot-scite-0.1.0.xpi` from the [releases page](https://github.com/dpletta/zot-scite/releases) or build it (see below).
2. In Zotero, go to **Tools → Plugins** (or **Edit → Preferences → Plugins** on macOS).
3. Click the gear icon (⚙️) → **Install Plugin from File...**
4. Select the `.xpi` file and confirm.
5. Restart Zotero when prompted.

### From source

```bash
git clone https://github.com/dpletta/zot-scite
cd zot-scite
uv venv && uv sync          # for the Python build helper
bash build/build.sh          # produces build/zot-scite-0.1.0.xpi
# Then install the .xpi in Zotero as above.
```

## Usage

### Single item

1. Right-click a citation in your Zotero library.
2. Select **"Fetch Scite Metadata"**.
3. If Scite has data and there are field differences, you'll see a dialog:

```
Fetch Scite Metadata
Source: papers | DOI: 10.1038/nature12373

  [✓] Field          Current (Zotero)        Scite Value
  [✓] Title           Nanometre-scale th...   Nanometre-scale thermometry...
  [✓] Authors         Kucsko, G; Maurer...   Kucsko, Georg; Maurer, Peter C.
  [✓] Date            2013-08-01              2013
  [✓] Publication     Nature                  Nature

  [Select All] [Deselect All] [Cancel] [Accept Selected]
```

4. Check/uncheck fields, then click **Accept Selected**. Unchecked fields keep their current Zotero values.

### Batch (multiple items)

1. Select multiple items in your Zotero library (Cmd/Ctrl+click or Shift+click).
2. Right-click → **"Fetch Scite Metadata (Batch)"**.
3. By default, you'll get a conflict dialog for each item that has differences. To skip dialogs and auto-accept all Scite values, enable **Auto-overwrite** in the plugin preferences.
4. A summary appears when complete: `X updated, Y skipped, Z failed`.

### Preferences

Go to **Zotero → Preferences → Scite** (or **Edit → Preferences → Scite** on macOS):

- **Login with Scite (OAuth)**: Opens your browser for Scite OAuth login. Required for title-based search. Not needed for DOI-based lookup.
- **Auto-overwrite**: When enabled, batch fetch silently overwrites all fields with Scite data (no conflict dialogs).

## How it works

| Scenario | API endpoint | Auth needed |
|---|---|---|
| Item has a DOI | `GET /papers/{doi}` | No (uncapped) |
| No DOI, has title | `GET /api_partner/search?term={title}` | Yes (Bearer token) |
| Neither | Skipped | — |

### OAuth flow

The plugin uses OAuth 2.1 with PKCE (no client secret). The flow:

1. Dynamic Client Registration at `/mcp/oauth/register`
2. Generate PKCE code_verifier + code_challenge (S256)
3. Open browser to `/mcp/oauth/authorize`
4. Local HTTP server on port 17345 captures the redirect callback
5. Exchange authorization code at `/mcp/oauth/token`
6. Store access + refresh tokens in Zotero preferences
7. Auto-refresh when the token expires (2-hour lifetime)

### Field mapping

| Scite field | Zotero field |
|---|---|
| `title` | `title` |
| `abstract` | `abstractNote` |
| `authors[]` | `creators` (author type) |
| `year` | `date` |
| `journal` | `publicationTitle` |
| `shortJournal` | `journalAbbreviation` |
| `publisher` | `publisher` |
| `volume` | `volume` |
| `issue` | `issue` |
| `page` | `pages` |
| `issns[]` | `ISSN` |
| `doi` | `DOI` |

## Development

### Project structure

```
zot-scite/
├── manifest.json            # Plugin manifest (Zotero 7 format)
├── bootstrap.js             # Entry point — lifecycle + menu wiring
├── src/
│   ├── oauth.js             # OAuth 2.1 PKCE flow
│   ├── scite-client.js      # Scite API client (papers + search)
│   ├── field-mapper.js      # Scite → Zotero field mapping + conflict detection
│   └── ui-helper.js         # Conflict dialog, progress, alerts
├── preferences/
│   └── preferences.html     # Preferences panel
├── build/
│   └── build.sh             # .xpi packaging script
└── pyproject.toml           # Python deps (build tooling only)
```

### Build

```bash
bash build/build.sh
# → build/zot-scite-0.1.0.xpi
```

### API testing

The Python venv (httpx) is for testing the Scite API during development:

```bash
uv venv && uv sync
source .venv/bin/activate
python3 -c "import httpx; print(httpx.get('https://api.scite.ai/papers/10.1038/nature12373').json()['title'])"
```

## Limitations

- The Scite `/papers/{doi}` endpoint is uncapped and requires no auth, but the search endpoint (`/api_partner/search`) requires a Bearer token (Scite premium subscription).
- Rate limit without auth: 10 req/s, 40 req/min. With auth: higher limits.
- The OAuth callback server listens on `localhost:17345`. If that port is blocked, login will time out.
- The plugin does not change item types (e.g., journalArticle → bookSection) even if Scite returns a different type, to avoid data loss from type-specific field changes.

## License

MIT — see [LICENSE](LICENSE).

## Scite API docs

- [API documentation](https://api.scite.ai/docs)
- [OAuth/MCP setup](https://scite.ai/mcp)
- Terms of use: contact sales@scite.ai for commercial use.