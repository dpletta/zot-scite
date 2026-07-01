/*
 * FieldMapper — maps Scite paper data to Zotero item fields and detects conflicts.
 *
 * Scite paper object fields -> Zotero item fields:
 *   title           -> title
 *   abstract        -> abstractNote
 *   authors[]       -> creators (author type)
 *   year            -> date (normalized to YYYY)
 *   journal         -> publicationTitle / journal
 *   shortJournal   -> journalAbbreviation
 *   publisher       -> publisher
 *   volume          -> volume
 *   issue            -> issue
 *   page             -> pages
 *   issns           -> ISSN
 *   doi             -> DOI
 *   type            -> itemType (mapped)
 *   keywords        -> tags
 */

/* global Zotero */

var FieldMapper = (function () {
  // Scite type -> Zotero itemType
  const TYPE_MAP = {
    "journal-article": "journalArticle",
    "book-chapter": "bookSection",
    preprint: "preprint",
    "conference-paper": "conferencePaper",
    "dataset": "dataset",
    "report": "report",
    thesis: "thesis",
  };

  // Fields we manage, in display order
  const MANAGED_FIELDS = [
    { scite: "title", zotero: "title", label: "Title" },
    { scite: "abstract", zotero: "abstractNote", label: "Abstract" },
    { scite: "authors", zotero: "creators", label: "Authors" },
    { scite: "year", zotero: "date", label: "Date" },
    { scite: "journal", zotero: "publicationTitle", label: "Publication" },
    { scite: "shortJournal", zotero: "journalAbbreviation", label: "Journal Abbrev." },
    { scite: "publisher", zotero: "publisher", label: "Publisher" },
    { scite: "volume", zotero: "volume", label: "Volume" },
    { scite: "issue", zotero: "issue", label: "Issue" },
    { scite: "page", zotero: "pages", label: "Pages" },
    { scite: "issns", zotero: "ISSN", label: "ISSN" },
    { scite: "doi", zotero: "DOI", label: "DOI" },
  ];

  // -- normalize Scite values to strings ---------------------

  function _normalizeSciteValue(sciteData, fieldDef) {
    const val = sciteData[fieldDef.scite];
    if (val == null) return null;

    switch (fieldDef.scite) {
      case "authors":
        return val
          .map((a) => {
            const family = a.family || "";
            const given = a.given || "";
            return given ? `${family}, ${given}` : family;
          })
          .join("; ");

      case "issns":
        return Array.isArray(val) ? val.join(", ") : String(val);

      case "year":
        return val ? String(val) : null;

      default:
        return String(val).trim() || null;
    }
  }

  // -- get current Zotero field value -------------------------

  function _getZoteroValue(item, fieldDef) {
    if (fieldDef.zotero === "creators") {
      // Serialize creators
      const creators = item.getCreators();
      if (!creators.length) return null;
      return creators
        .map((c) => {
          if (c.name) return c.name; // single-field creator
          const last = c.lastName || "";
          const first = c.firstName || "";
          return first ? `${last}, ${first}` : last;
        })
        .join("; ");
    }
    return item.getField(fieldDef.zotero) || null;
  }

  // -- compare fields, find conflicts ------------------------

  function compareFields(item, sciteData) {
    const conflicts = [];

    for (const fieldDef of MANAGED_FIELDS) {
      const sciteVal = _normalizeSciteValue(sciteData, fieldDef);
      if (!sciteVal) continue; // skip fields Scite doesn't have

      const zotVal = _getZoteroValue(item, fieldDef);

      if (!zotVal) {
        // Zotero field is empty — Scite has data, not a conflict but worth adding
        conflicts.push({
          fieldDef,
          sciteVal,
          zotVal: null,
          status: "new", // new field, no existing value
        });
      } else if (_normalizeForCompare(zotVal) !== _normalizeForCompare(sciteVal)) {
        // Values differ — this is a conflict
        conflicts.push({
          fieldDef,
          sciteVal,
          zotVal,
          status: "conflict",
        });
      }
      // If they match, no action needed
    }

    return conflicts;
  }

  function _normalizeForCompare(s) {
    if (!s) return "";
    return String(s)
      .trim()
      .toLowerCase()
      .replace(/[.\s,;:]+$/g, "")
      .replace(/^(?:https?:\/\/)?(?:dx\.)?doi\.org\//i, "");
  }

  // -- apply accepted fields to a Zotero item -----------------

  function applyFields(item, acceptedData) {
    // acceptedData can be the full sciteData object (apply all non-null)
    // or a subset with only accepted fields.
    for (const fieldDef of MANAGED_FIELDS) {
      let val;
      if (acceptedData._fields && acceptedData._fields[fieldDef.scite] !== undefined) {
        val = acceptedData._fields[fieldDef.scite];
      } else {
        val = _normalizeSciteValue(acceptedData, fieldDef);
      }

      if (!val) continue;

      if (fieldDef.zotero === "creators") {
        _applyCreators(item, acceptedData);
      } else {
        item.setField(fieldDef.zotero, val);
      }
    }

    // Apply type if available and different
    if (acceptedData.type && TYPE_MAP[acceptedData.type]) {
      const targetType = TYPE_MAP[acceptedData.type];
      // Only change type if the item is currently a less-specific type
      // or if it's already the same type (no-op)
      // We don't want to change from book to journalArticle etc
      // unless the user explicitly accepts it
      // For now, skip type changes — they're risky
    }
  }

  function _applyCreators(item, sciteData) {
    const authors = sciteData.authors || [];
    if (!authors.length) return;

    const creators = authors.map((a) => {
      // Zotero creator format
      if (a.family || a.given) {
        return {
          creatorType: "author",
          firstName: a.given || "",
          lastName: a.family || "",
        };
      }
      // Fallback: treat authorName as a single-field name
      if (a.authorName) {
        return {
          creatorType: "author",
          name: a.authorName,
        };
      }
      return null;
    }).filter(Boolean);

    item.setCreators(creators);
  }

  // -- get field list for UI ----------------------------------

  function getManagedFields() {
    return MANAGED_FIELDS;
  }

  function getFieldLabel(fieldDef) {
    return fieldDef.label;
  }

  return { compareFields, applyFields, getManagedFields, getFieldLabel, TYPE_MAP };
})();