/*
 * UIHelper — progress indicators, conflict resolution dialog, alerts.
 *
 * The conflict dialog is built using Zotero's built-in XUL/HTML dialog
 * infrastructure (Zotero 7 uses a mix of XUL and HTML).
 *
 * The dialog shows a table of fields with three columns:
 *   Field | Current (Zotero) | Scite Value
 * Each row has a checkbox (checked = accept Scite value).
 * Buttons: "Accept Selected", "Accept All", "Cancel".
 */

/* global Zotero, document, window */

var UIHelper = (function () {
  // -- alerts -------------------------------------------------

  function showAlert(msg) {
    // Use Zotero's built-in alert if available, otherwise window.alert
    if (Zotero && Zotero.alert) {
      Zotero.alert(null, "Scite Metadata", msg);
    } else {
      window.alert(msg);
    }
  }

  // -- progress indicators ------------------------------------

  function setProgress(msg) {
    // Use Zotero's progress window if available
    if (Zotero && Zotero.ProgressWindow) {
      const pw = new Zotero.ProgressWindow();
      pw.changeHeadline("Scite Metadata");
      pw.addDescription(msg);
      pw.show();
      _currentProgress = pw;
    }
  }

  function clearProgress() {
    if (_currentProgress) {
      _currentProgress.close();
      _currentProgress = null;
    }
  }

  let _currentProgress = null;

  function makeBatchProgress(total) {
    return {
      _current: 0,
      _total: total,
      _pw: null,

      update(current, total, title) {
        this._current = current;
        this._total = total;
        if (Zotero && Zotero.ProgressWindow) {
          if (!this._pw) {
            this._pw = new Zotero.ProgressWindow();
            this._pw.changeHeadline("Scite Batch Fetch");
            this._pw.show();
          }
          this._pw.addDescription(`[${current}/${total}] ${title || ""}`);
        }
      },

      close() {
        if (this._pw) {
          // Auto-close after a short delay
          this._pw.startCloseTimer(2000);
          this._pw = null;
        }
      },
    };
  }

  // -- conflict resolution dialog -----------------------------

  /**
   * Shows a modal dialog with field-by-field conflict resolution.
   *
   * @param {Zotero.Item} item - the Zotero item
   * @param {Object} sciteData - the Scite paper data
   * @param {Array} conflicts - from FieldMapper.compareFields
   * @returns {Object|null} the accepted sciteData subset, or null if cancelled
   */
  async function showConflictDialog(item, sciteData, conflicts) {
    if (!conflicts.length) {
      // No conflicts — no changes needed
      return sciteData;
    }

    return new Promise((resolve) => {
      _buildDialog(item, sciteData, conflicts, resolve);
    });
  }

  function _buildDialog(item, sciteData, conflicts, resolveCallback) {
    // Use a XUL dialog window (Zotero 7 still supports XUL dialogs)
    const dialog = window.openDialog(
      "about:blank",
      "zot-scite-conflict-dialog",
      "chrome,centerscreen,modal,resizable,width=650,height=500",
      null
    );

    dialog.addEventListener("load", function () {
      _populateDialog(dialog, item, sciteData, conflicts, resolveCallback);
    });
  }

  function _populateDialog(dialog, item, sciteData, conflicts, resolveCallback) {
    const doc = dialog.document;

    doc.title = "Scite Metadata — Review Changes";

    // Basic styles
    const style = doc.createElement("style");
    style.textContent = `
      body { font-family: -apple-system, sans-serif; margin: 12px; font-size: 13px; }
      h2 { margin: 0 0 8px 0; font-size: 15px; }
      .subtitle { color: #666; margin-bottom: 12px; }
      table { width: 100%; border-collapse: collapse; }
      th { text-align: left; padding: 6px 8px; background: #f0f0f0; border-bottom: 1px solid #ccc; font-size: 12px; }
      td { padding: 6px 8px; border-bottom: 1px solid #eee; vertical-align: top; }
      .field-name { font-weight: 600; white-space: nowrap; }
      .zotero-val { color: #999; max-width: 200px; word-wrap: break-word; }
      .scite-val { color: #222; max-width: 200px; word-wrap: break-word; }
      .scite-val.new { color: #0066cc; }
      .scite-val.conflict { color: #cc3300; }
      .scite-val.match { color: #009900; }
      .actions { margin-top: 12px; display: flex; gap: 8px; justify-content: flex-end; }
      button { padding: 6px 16px; font-size: 13px; cursor: pointer; }
      .btn-accept { background: #2a7fff; color: white; border: none; border-radius: 4px; }
      .btn-accept:hover { background: #1a6fdf; }
      .btn-cancel { background: #f0f0f0; border: 1px solid #ccc; border-radius: 4px; }
      .btn-cancel:hover { background: #e0e0e0; }
      .btn-all { background: #e8f0fe; border: 1px solid #2a7fff; color: #2a7fff; border-radius: 4px; }
      .item-title { font-style: italic; color: #444; margin-bottom: 8px; }
      .checkbox-col { width: 30px; text-align: center; }
    `;
    doc.head.appendChild(style);

    // Body
    const body = doc.body || doc.documentElement;

    const h2 = doc.createElement("h2");
    h2.textContent = "Fetch Scite Metadata";
    body.appendChild(h2);

    const subtitle = doc.createElement("div");
    subtitle.className = "subtitle";
    subtitle.textContent = `Source: ${sciteData._source || "papers"} | DOI: ${
      sciteData.doi || "N/A"
    }`;
    body.appendChild(subtitle);

    const itemTitle = doc.createElement("div");
    itemTitle.className = "item-title";
    itemTitle.textContent = `"${item.getField("title")}"`;
    body.appendChild(itemTitle);

    // Table
    const table = doc.createElement("table");
    const thead = doc.createElement("thead");
    thead.innerHTML = `
      <tr>
        <th class="checkbox-col">✓</th>
        <th>Field</th>
        <th>Current (Zotero)</th>
        <th>Scite Value</th>
      </tr>
    `;
    table.appendChild(thead);

    const tbody = doc.createElement("tbody");

    const checkboxes = [];

    conflicts.forEach((conflict, idx) => {
      const tr = doc.createElement("tr");

      // Checkbox (checked by default — Scite is more likely correct)
      const tdCheck = doc.createElement("td");
      tdCheck.className = "checkbox-col";
      const cb = doc.createElement("input");
      cb.type = "checkbox";
      cb.checked = true; // default: accept Scite
      cb.dataset.idx = idx;
      tdCheck.appendChild(cb);
      checkboxes.push({ cb, conflict });
      tr.appendChild(tdCheck);

      // Field name
      const tdField = doc.createElement("td");
      tdField.className = "field-name";
      tdField.textContent = conflict.fieldDef.label;
      tr.appendChild(tdField);

      // Current Zotero value
      const tdZot = doc.createElement("td");
      tdZot.className = "zotero-val";
      tdZot.textContent = conflict.zotVal || "(empty)";
      tr.appendChild(tdZot);

      // Scite value
      const tdScite = doc.createElement("td");
      tdScite.className = "scite-val " + conflict.status;
      tdScite.textContent = conflict.sciteVal || "(empty)";
      tr.appendChild(tdScite);

      tbody.appendChild(tr);
    });

    table.appendChild(tbody);
    body.appendChild(table);

    // Action buttons
    const actions = doc.createElement("div");
    actions.className = "actions";

    const btnAll = doc.createElement("button");
    btnAll.className = "btn-all";
    btnAll.textContent = "Select All";
    btnAll.onclick = () => checkboxes.forEach((c) => (c.cb.checked = true));
    actions.appendChild(btnAll);

    const btnNone = doc.createElement("button");
    btnNone.className = "btn-all";
    btnNone.textContent = "Deselect All";
    btnNone.onclick = () => checkboxes.forEach((c) => (c.cb.checked = false));
    actions.appendChild(btnNone);

    const btnCancel = doc.createElement("button");
    btnCancel.className = "btn-cancel";
    btnCancel.textContent = "Cancel";
    btnCancel.onclick = () => {
      dialog.close();
      resolveCallback(null);
    };
    actions.appendChild(btnCancel);

    const btnAccept = doc.createElement("button");
    btnAccept.className = "btn-accept";
    btnAccept.textContent = "Accept Selected";
    btnAccept.onclick = () => {
      // Build the accepted data subset
      const accepted = { ...sciteData };
      accepted._fields = {};

      checkboxes.forEach(({ cb, conflict }) => {
        if (cb.checked) {
          // Mark this field for application
          accepted._fields[conflict.fieldDef.scite] = conflict.sciteVal;
        }
      });

      dialog.close();
      resolveCallback(accepted);
    };
    actions.appendChild(btnAccept);

    body.appendChild(actions);
  }

  return {
    showAlert,
    setProgress,
    clearProgress,
    makeBatchProgress,
    showConflictDialog,
  };
})();