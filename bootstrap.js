/*
 * zot-scite — Scite Metadata Fetcher for Zotero
 * Bootstrap lifecycle — called by Zotero's plugin system.
 *
 * This file ONLY handles lifecycle (install, startup, shutdown).
 * The actual ZotScite namespace is loaded from src/zot-scite.js.
 */

/* global Zotero, Services */

function install(data, reason) {
  Zotero.debug("[zot-scite] install");
}

function startup({ id, version, rootURI }) {
  Zotero.debug("[zot-scite] startup " + version);

  // Load all source files in order via loadSubScript into the window scope.
  // Each file uses `var` so the class attaches to the global object.
  const scripts = [
    "src/oauth.js",
    "src/scite-client.js",
    "src/field-mapper.js",
    "src/ui-helper.js",
    "src/zot-scite.js",
  ];

  for (const script of scripts) {
    Zotero.debug("[zot-scite] loading " + script);
    Services.scriptloader.loadSubScript(rootURI + script, window);
  }

  // Attach to Zotero namespace so overlay commands can find it
  if (typeof Zotero.ZotScite === "undefined") {
    Zotero.ZotScite = window.ZotScite;
  }
  Zotero.ZotScite.init();
}

function onMainWindowLoad({ window }) {
  Zotero.debug("[zot-scite] main window load");
  // Context menu items are registered via manifest overlay
}

function onMainWindowUnload({ window }) {
  Zotero.debug("[zot-scite] main window unload");
}

function shutdown(reason) {
  Zotero.debug("[zot-scite] shutdown: " + reason);
  // Clean up
  if (typeof Zotero !== "undefined" && Zotero.ZotScite) {
    delete Zotero.ZotScite;
  }
}