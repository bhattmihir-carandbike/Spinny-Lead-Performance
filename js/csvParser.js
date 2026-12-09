// Minimal RFC4180-ish CSV parser (handles quoted fields, embedded commas/newlines, "" escaping).
// Google's gviz CSV export follows this convention.
function parseCSV(text) {
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;
  let i = 0;
  const len = text.length;

  while (i < len) {
    const c = text[i];

    if (inQuotes) {
      if (c === '"') {
        if (text[i + 1] === '"') { field += '"'; i += 2; continue; }
        inQuotes = false; i++; continue;
      }
      field += c; i++; continue;
    }

    if (c === '"') { inQuotes = true; i++; continue; }
    if (c === ',') { row.push(field); field = ''; i++; continue; }
    if (c === '\r') { i++; continue; }
    if (c === '\n') {
      row.push(field); field = '';
      rows.push(row); row = [];
      i++; continue;
    }
    field += c; i++;
  }
  // last field/row
  if (field.length > 0 || row.length > 0) { row.push(field); rows.push(row); }

  // drop fully-empty trailing rows
  while (rows.length && rows[rows.length - 1].every(v => v === '')) rows.pop();

  return rows;
}

// Builds a header-name -> column-index map from the first row.
function buildColumnIndex(headerRow) {
  const idx = {};
  headerRow.forEach((name, i) => { idx[name.trim()] = i; });
  return idx;
}
