// Fetches both tabs, joins them, classifies every External row, and builds a
// pre-aggregated grid: grid[city][monthKey][source][statusBucket] = count.
// This grid is built ONCE per refresh; filter changes only read from it, so the
// UI never has to re-scan the full raw row set when a filter is toggled.

async function fetchTabCsv(tabName) {
  const url = gvizCsvUrl(SHEET_ID, tabName);
  let resp;
  try {
    resp = await fetch(url, { cache: 'no-store' });
  } catch (e) {
    throw new Error(`Network error fetching "${tabName}" tab: ${e.message}`);
  }
  if (!resp.ok) {
    throw new Error(`Google Sheets returned HTTP ${resp.status} for "${tabName}" tab. ` +
      `Check that the sheet is still shared as "Anyone with the link can view".`);
  }
  const text = await resp.text();
  if (!text || !text.trim()) {
    throw new Error(`"${tabName}" tab returned empty data.`);
  }
  const rows = parseCSV(text);
  if (rows.length < 1) throw new Error(`"${tabName}" tab has no header row.`);
  const header = rows[0];
  const colIdx = buildColumnIndex(header);
  return { header, colIdx, rows: rows.slice(1) };
}

function requireColumns(colIdx, names, tabLabel) {
  const missing = names.filter(n => !(n in colIdx));
  if (missing.length) {
    throw new Error(`"${tabLabel}" tab is missing expected column(s): ${missing.join(', ')}. ` +
      `The dashboard cannot proceed safely without them.`);
  }
}

// Builds a map: normalized External Lead ID -> { sources: Set<string>, count: number }
function buildInternalIndex(internal) {
  const { colIdx, rows } = internal;
  requireColumns(colIdx, ['External Lead ID', 'Source'], 'Internal');
  const idCol = colIdx['External Lead ID'];
  const srcCol = colIdx['Source'];

  const map = new Map();
  const dq = {
    totalRows: rows.length,
    blankExternalLeadId: 0,
    duplicateExternalLeadIds: 0,
    blankSource: 0,
  };

  for (const r of rows) {
    const rawId = r[idCol];
    if (isBlankLike(rawId)) { dq.blankExternalLeadId++; continue; }
    const id = normId(rawId);
    const rawSrc = r[srcCol];
    if (isBlankLike(rawSrc)) dq.blankSource++;

    if (!map.has(id)) map.set(id, { sources: new Set(), count: 0 });
    const entry = map.get(id);
    entry.sources.add(isBlankLike(rawSrc) ? '' : String(rawSrc).trim());
    entry.count++;
  }

  let dupCount = 0;
  for (const entry of map.values()) if (entry.count > 1) dupCount++;
  dq.duplicateExternalLeadIds = dupCount;

  return { map, dq };
}

function resolveSource(ownershipRaw, internalIndex, dq) {
  if (isBlankLike(ownershipRaw)) {
    dq.ownershipBlank++;
    return 'Not Mapped';
  }
  const key = normId(ownershipRaw);
  const entry = internalIndex.map.get(key);
  if (!entry) {
    dq.unmatchedNonBlank++;
    return 'Not Mapped';
  }
  if (entry.count > 1) {
    dq.duplicateOwnershipMatches++;
  }
  if (entry.sources.size > 1) {
    dq.conflictingSourceIds++;
    return 'Not Mapped'; // cannot confidently pick one -> do not guess
  }
  const rawSource = [...entry.sources][0] || '';
  const normalized = rawSource.trim().toLowerCase();
  if (normalized in SOURCE_MAP) {
    dq.mapped++;
    return SOURCE_MAP[normalized];
  }
  if (rawSource !== '') {
    dq.unexpectedSourceValues.add(rawSource);
  }
  dq.unexpectedSourceCount++;
  return 'Not Mapped';
}

function classifyStatus(rawStatus, dq) {
  if (isBlankLike(rawStatus)) {
    dq.blankStatus++;
    return 'Other';
  }
  const s = String(rawStatus).trim();
  if (s === VISIT_STATUS) return 'Visit';
  if (s === RETAILED_STATUS) return 'Retailed';
  if (LOST_PURCHASED_STATUSES.has(s)) return 'LostPurchased';
  return 'Other';
}

async function loadAndProcessData() {
  const [externalRaw, internalRaw] = await Promise.all([
    fetchTabCsv(TAB_EXTERNAL),
    fetchTabCsv(TAB_INTERNAL),
  ]);

  requireColumns(externalRaw.colIdx, ['id', 'city', 'Lead_date', 'Current_Status', 'Ownership'], 'External');

  const internalIndex = buildInternalIndex(internalRaw);

  const dq = {
    externalTotalRows: externalRaw.rows.length,
    ownershipBlank: 0,
    unmatchedNonBlank: 0,
    mapped: 0,
    duplicateOwnershipMatches: 0,
    conflictingSourceIds: 0,
    unexpectedSourceCount: 0,
    unexpectedSourceValues: new Set(),
    blankStatus: 0,
    invalidDates: 0,
    blankCity: 0,
    internal: internalIndex.dq,
  };

  const { colIdx } = externalRaw;
  const idCol = colIdx['id'];
  const cityCol = colIdx['city'];
  const dateCol = colIdx['Lead_date'];
  const statusCol = colIdx['Current_Status'];
  const ownershipCol = colIdx['Ownership'];

  // Track duplicate External "id" values (should be 0 on clean data, but verify every refresh).
  const seenIds = new Set();
  let dupIdCount = 0;

  // grid[city][monthKey][source][statusBucket] = count
  const grid = {};
  const citySet = new Set();
  const monthSet = new Set();
  let skippedInvalidDate = 0;

  for (const r of externalRaw.rows) {
    const rawId = r[idCol];
    if (!isBlankLike(rawId)) {
      const idNorm = normId(rawId);
      if (seenIds.has(idNorm)) dupIdCount++; else seenIds.add(idNorm);
    }

    let city = r[cityCol];
    if (isBlankLike(city)) { dq.blankCity++; city = 'Unknown'; } else { city = String(city).trim(); }

    const date = parseFlexibleDate(r[dateCol]);
    if (!date) { dq.invalidDates++; skippedInvalidDate++; continue; }
    const monthKey = `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;

    const source = resolveSource(r[ownershipCol], internalIndex, dq);
    const statusBucket = classifyStatus(r[statusCol], dq);

    citySet.add(city);
    monthSet.add(monthKey);

    if (!grid[city]) grid[city] = {};
    if (!grid[city][monthKey]) grid[city][monthKey] = {};
    if (!grid[city][monthKey][source]) {
      grid[city][monthKey][source] = { Visit: 0, LostPurchased: 0, Retailed: 0, Other: 0 };
    }
    grid[city][monthKey][source][statusBucket]++;
  }

  dq.duplicateExternalIds = dupIdCount;
  dq.skippedInvalidDate = skippedInvalidDate;
  dq.unexpectedSourceValues = [...dq.unexpectedSourceValues];

  const months = [...monthSet].sort().reverse(); // descending, latest first
  const cities = [...citySet].sort((a, b) => a.localeCompare(b));

  return { grid, months, cities, dq, refreshedAt: new Date() };
}
