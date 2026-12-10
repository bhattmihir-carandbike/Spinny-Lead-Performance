// Fetches both tabs, joins them, classifies every External row, and builds a
// pre-aggregated grid: grid[city][monthKey][source][statusBucket] = {
//   leads,                         // leads created in this city/month/source/status -- same in both modes
//   onCreate: { tds, tdc, token, delivery },  // milestones attributed to the LEAD's own creation month
//   onUpdate: { tds, tdc, token, delivery },  // milestones attributed to the MILESTONE's own month
// }
// This grid is built ONCE per refresh; filter changes AND reporting-mode toggles only
// read from it, so neither ever re-scans the full raw row set.
//
// On Create vs On Update only changes which monthKey a milestone event lands under --
// never the row's City, Source or Status, which always come from the original lead
// record (see resolveSource/classifyStatus below). This is why a single pass over the
// External rows can populate both modes at once: for every row we know its own city,
// source, status and lead-creation month up front, and attach each populated milestone
// to grid[city][leadMonthKey][source][status].onCreate, and separately to
// grid[city][<that milestone's own month>][source][status].onUpdate. The onUpdate target
// bucket may be a month that has no leads of its own for that city/source/status --
// that's expected (see spec section 9) and the bucket is auto-vivified on demand.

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

// `ownershipRaw` is the External row's own-record reference used to join into Internal
// (the External column is named "External_user_id" in the sheet; it plays the same
// "Ownership" role the dashboard's data-quality labels describe).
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

function zeroBucket() {
  return {
    leads: 0,
    onCreate: { tds: 0, tdc: 0, token: 0, delivery: 0 },
    onUpdate: { tds: 0, tdc: 0, token: 0, delivery: 0 },
  };
}

function ensureBucket(grid, city, monthKey, source, statusBucket) {
  if (!grid[city]) grid[city] = {};
  if (!grid[city][monthKey]) grid[city][monthKey] = {};
  if (!grid[city][monthKey][source]) grid[city][monthKey][source] = {};
  if (!grid[city][monthKey][source][statusBucket]) {
    grid[city][monthKey][source][statusBucket] = zeroBucket();
  }
  return grid[city][monthKey][source][statusBucket];
}

const MILESTONE_FIELDS = ['tds', 'tdc', 'token', 'delivery'];

async function loadAndProcessData() {
  const [externalRaw, internalRaw] = await Promise.all([
    fetchTabCsv(TAB_EXTERNAL),
    fetchTabCsv(TAB_INTERNAL),
  ]);

  requireColumns(externalRaw.colIdx,
    ['id', 'city', 'Lead_date', 'Current_Status', 'External_user_id', 'TDS', 'TDC', 'Token', 'Delivery'],
    'External');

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
    invalidMilestoneDates: { tds: 0, tdc: 0, token: 0, delivery: 0 },
    conflictingMilestoneIds: 0,
    // Ingestion-time running totals, used in render.js to independently cross-check the
    // grid-summed totals for each mode (see "Data reconciliation" in render.js).
    onCreateTotals: { tds: 0, tdc: 0, token: 0, delivery: 0 },
    onUpdateTotals: { tds: 0, tdc: 0, token: 0, delivery: 0 },
    internal: internalIndex.dq,
  };

  const { colIdx } = externalRaw;
  const idCol = colIdx['id'];
  const cityCol = colIdx['city'];
  const dateCol = colIdx['Lead_date'];
  const statusCol = colIdx['Current_Status'];
  const ownershipCol = colIdx['External_user_id'];
  const milestoneCol = { tds: colIdx['TDS'], tdc: colIdx['TDC'], token: colIdx['Token'], delivery: colIdx['Delivery'] };

  // Track duplicate External "id" values (should be 0 on clean data, but verify every refresh).
  const seenIds = new Set();
  let dupIdCount = 0;

  // For every id that recurs across rows, track the distinct non-blank raw values seen for
  // each milestone field, so a genuine conflict (same lead, different recorded dates) can be
  // flagged rather than silently resolved by picking whichever row happened to come first.
  const idMilestoneValues = new Map();

  const grid = {};
  const citySet = new Set();
  const monthSet = new Set();
  let skippedInvalidDate = 0;

  for (const r of externalRaw.rows) {
    const rawId = r[idCol];
    let idNorm = '';
    if (!isBlankLike(rawId)) {
      idNorm = normId(rawId);
      if (seenIds.has(idNorm)) dupIdCount++; else seenIds.add(idNorm);
    }

    let city = r[cityCol];
    if (isBlankLike(city)) { dq.blankCity++; city = 'Unknown'; } else { city = String(city).trim(); }

    const leadDate = parseFlexibleDate(r[dateCol]);
    if (!leadDate) { dq.invalidDates++; skippedInvalidDate++; continue; }
    const leadMonthKey = dateToMonthKey(leadDate);

    const source = resolveSource(r[ownershipCol], internalIndex, dq);
    const statusBucket = classifyStatus(r[statusCol], dq);

    citySet.add(city);
    monthSet.add(leadMonthKey);

    const leadBucket = ensureBucket(grid, city, leadMonthKey, source, statusBucket);
    leadBucket.leads++;

    if (idNorm) {
      if (!idMilestoneValues.has(idNorm)) {
        idMilestoneValues.set(idNorm, { tds: new Set(), tdc: new Set(), token: new Set(), delivery: new Set() });
      }
      const rec = idMilestoneValues.get(idNorm);
      for (const key of MILESTONE_FIELDS) {
        const raw = r[milestoneCol[key]];
        if (!isBlankLike(raw)) rec[key].add(String(raw).trim());
      }
    }

    for (const key of MILESTONE_FIELDS) {
      const raw = r[milestoneCol[key]];
      if (isBlankLike(raw)) continue; // not reached yet -- never a milestone completion
      const mDate = parseFlexibleDate(raw);
      if (!mDate) { dq.invalidMilestoneDates[key]++; continue; }
      const mMonthKey = dateToMonthKey(mDate);
      monthSet.add(mMonthKey);

      leadBucket.onCreate[key]++;
      dq.onCreateTotals[key]++;

      const updateBucket = ensureBucket(grid, city, mMonthKey, source, statusBucket);
      updateBucket.onUpdate[key]++;
      dq.onUpdateTotals[key]++;
    }
  }

  let conflictingMilestoneIds = 0;
  for (const rec of idMilestoneValues.values()) {
    if (MILESTONE_FIELDS.some(key => rec[key].size > 1)) conflictingMilestoneIds++;
  }
  dq.conflictingMilestoneIds = conflictingMilestoneIds;

  dq.duplicateExternalIds = dupIdCount;
  dq.skippedInvalidDate = skippedInvalidDate;
  dq.unexpectedSourceValues = [...dq.unexpectedSourceValues];

  const months = [...monthSet].sort().reverse(); // descending, latest first
  const cities = [...citySet].sort((a, b) => a.localeCompare(b));

  return { grid, months, cities, dq, refreshedAt: new Date() };
}
