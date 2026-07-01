/*
 * zot-scite — Scite Metadata Fetcher for Zotero
 * Main module — loaded into window scope via loadSubScript.
 *
 * Defines the ZotScite namespace object with public methods called by
 * the manifest overlay commands.
 */

var ZotScite = (function () {
  let _initialized = false;
  let _apiClient = null;
  let _oauthManager = null;
  let _fieldMapper = null;
  let _uiHelper = null;

  // -------------------------------------------------- lifecycle

  function init() {
    if (_initialized) return;
    _initialized = true;

    _fieldMapper = FieldMapper;
    _uiHelper = UIHelper;
    _oauthManager = OAuthManager;
    _apiClient = SciteClient;

    Zotero.debug("[zot-scite] initialized");
  }

  // -------------------------------------------------- item selection

  function _getSelectedItems() {
    const items = Zotero.getActiveZoteroPane().getSelectedItems();
    // Only regular items (not attachments, notes, etc.)
    return items.filter(
      (it) => it.isRegularItem && it.isRegularItem()
    );
  }

  // -------------------------------------------------- single fetch

  async function _fetchSingle(item) {
    try {
      _uiHelper.setProgress("Fetching Scite metadata...");

      const sciteData = await _apiClient.fetchMetadataForItem(item, _oauthManager);
      if (!sciteData) {
        _uiHelper.clearProgress();
        _uiHelper.showAlert(
          `No Scite data found for "${item.getField("title")}".`
        );
        return;
      }

      _uiHelper.clearProgress();

      const conflicts = _fieldMapper.compareFields(item, sciteData);

      // Show the conflict resolution dialog
      const acceptedFields = await _uiHelper.showConflictDialog(
        item,
        sciteData,
        conflicts
      );

      if (!acceptedFields) {
        return; // user cancelled
      }

      // Apply accepted fields
      _fieldMapper.applyFields(item, acceptedFields);
      await item.saveTx();

      _uiHelper.showAlert(
        `Updated "${item.getField("title")}" with Scite metadata.`
      );
    } catch (e) {
      _uiHelper.clearProgress();
      Zotero.debug(`[zot-scite] error: ${e}`);
      _uiHelper.showAlert(`Error: ${e.message || e}`);
    }
  }

  // -------------------------------------------------- batch fetch

  async function _fetchBatch(items) {
    const results = { updated: 0, skipped: 0, failed: 0, errors: [] };
    const progress = _uiHelper.makeBatchProgress(items.length);

    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      progress.update(i + 1, items.length, item.getField("title"));

      try {
        const sciteData = await _apiClient.fetchMetadataForItem(
          item,
          _oauthManager
        );
        if (!sciteData) {
          results.skipped++;
          continue;
        }

        const autoOverwrite = Zotero.Prefs.get(
          "extensions.zotero.zot-scite.autoOverwrite"
        );

        if (autoOverwrite) {
          // Auto-apply all Scite fields, overwriting existing
          _fieldMapper.applyFields(item, sciteData);
          await item.saveTx();
          results.updated++;
        } else {
          // Show conflict dialog per item
          const conflicts = _fieldMapper.compareFields(item, sciteData);
          if (conflicts.length === 0) {
            // No conflicts — just apply the new fields
            _fieldMapper.applyFields(item, sciteData);
            await item.saveTx();
            results.updated++;
          } else {
            const accepted = await _uiHelper.showConflictDialog(
              item,
              sciteData,
              conflicts
            );
            if (accepted) {
              _fieldMapper.applyFields(item, accepted);
              await item.saveTx();
              results.updated++;
            } else {
              results.skipped++;
            }
          }
        }
      } catch (e) {
        results.failed++;
        results.errors.push(`${item.getField("title")}: ${e.message || e}`);
      }
    }

    progress.close();

    let msg = `Batch complete: ${results.updated} updated, ${results.skipped} skipped, ${results.failed} failed.`;
    if (results.errors.length) {
      msg += "\n\nErrors:\n" + results.errors.slice(0, 10).join("\n");
      if (results.errors.length > 10)
        msg += `\n... and ${results.errors.length - 10} more.`;
    }
    _uiHelper.showAlert(msg);
  }

  // -------------------------------------------------- public API

  return {
    init,

    /** Called from context menu — single or multi item. */
    async fetchFromContextMenu() {
      init();
      const items = _getSelectedItems();
      if (!items.length) {
        _uiHelper.showAlert("No items selected.");
        return;
      }
      if (items.length === 1) {
        await _fetchSingle(items[0]);
      } else {
        await _fetchBatch(items);
      }
    },

    /** Explicit batch entry point. */
    async fetchBatchFromContextMenu() {
      init();
      const items = _getSelectedItems();
      if (!items.length) {
        _uiHelper.showAlert("No items selected.");
        return;
      }
      await _fetchBatch(items);
    },

    /** Preferences window calls this. */
    get apiClient() {
      init();
      return _apiClient;
    },
    get oauthManager() {
      init();
      return _oauthManager;
    },
  };
})();