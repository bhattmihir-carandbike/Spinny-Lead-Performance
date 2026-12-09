// ---- Google Sheet connection ----
// The dashboard reads directly from Google's public "gviz" CSV export for each tab.
// This requires NO API key and NO credentials -- it only works because the sheet is
// shared as "Anyone with the link can view". If that sharing setting is ever changed
// to private, these fetches will fail and the dashboard will show a clear error
// (see README.md, section "Data connection").
const SHEET_ID = '1NLr50tz7-AfZ_GS8s1j33zWsD8Ivf_PoyC4CRyO-7MM';
const TAB_EXTERNAL = 'External';
const TAB_INTERNAL = 'Internal';

function gvizCsvUrl(sheetId, tabName) {
  return `https://docs.google.com/spreadsheets/d/${sheetId}/gviz/tq?tqx=out:csv&sheet=${encodeURIComponent(tabName)}`;
}

// ---- Source mapping (Internal.Source -> dashboard Source bucket) ----
// Keys are lower-cased + trimmed before lookup. Any value not in this map is
// treated as "unexpected" and flagged in the data-quality panel (never silently
// folded into an existing bucket).
const SOURCE_MAP = {
  'desktop': 'Organic',
  'mobile': 'Organic',
  'facebook': 'Meta',
  'internal': 'Cross Sell',
  'na': 'Cross Sell',
};

const SOURCES = ['Meta', 'Organic', 'Cross Sell', 'Not Mapped'];
const SOURCES_WITH_TOTAL = [...SOURCES, 'Total'];

const SOURCE_CSS_CLASS = {
  'Meta': 'meta',
  'Organic': 'organic',
  'Cross Sell': 'crosssell',
  'Not Mapped': 'notmapped',
  'Total': 'total',
};

// ---- Status classification (External.Current_Status -> bucket) ----
const VISIT_STATUS = 'Visit Completed';
const RETAILED_STATUS = 'Delivery done';
const LOST_PURCHASED_STATUSES = new Set([
  'Bought a new car | Option not available',
  'Bought a new car | Pricing issues',
  'Bought a new car | Quality issues',
  'Bought Another Car | New',
  'Bought Another Car | Old',
  'Bought from competitors | Option not available',
  'Bought from competitors | Pricing issues',
  'Bought from friends/family | Option not available',
  'Bought from friends/family | Pricing issues',
  'Bought from offline dealer | Option not available',
  'Bought from offline dealer | Pricing issues',
]);
const STATUS_BUCKETS = ['Visit', 'LostPurchased', 'Retailed', 'Other'];
const STATUS_BUCKET_LABELS = {
  Visit: 'Visit',
  LostPurchased: 'Lost Purchased',
  Retailed: 'Retailed',
  Other: 'Other / In progress',
};

// ---- Metrics (exact order required) ----
// `label` is the compact header text shown in the grid; `full` is the complete
// description shown as a hover tooltip (title attribute) on the header cell.
const METRICS = [
  { key: 'leads', label: 'Leads', full: 'Leads', type: 'count' },
  { key: 'visit', label: 'Visit', full: 'Visit', type: 'count' },
  { key: 'lost', label: 'Lost Purchased', full: 'Lost Purchased', type: 'count' },
  { key: 'retailed', label: 'Retailed', full: 'Retailed', type: 'count' },
  { key: 'leadToVisit', label: 'L2V', full: 'Lead to Visit', type: 'pct' },
  { key: 'leadToRetail', label: 'L2R', full: 'Lead to Retail', type: 'pct' },
  { key: 'visitToRetail', label: 'V2R', full: 'Visit to Retail', type: 'pct' },
  { key: 'leadToLost', label: 'L2LP', full: 'Lead to Lost Purchased', type: 'pct' },
  { key: 'contribution', label: 'Contrib%', full: 'Contribution Percentage', type: 'pct' },
];

// Condensed metric set shown when a source group is collapsed.
const METRICS_CONDENSED_KEYS = new Set(['leads', 'leadToRetail', 'contribution']);

const MONTH_ABBR = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function monthKeyToLabel(monthKey) {
  const [y, m] = monthKey.split('-').map(Number);
  return `${MONTH_ABBR[m - 1]}'${String(y).slice(2)}`;
}

function normId(v) {
  if (v === null || v === undefined) return '';
  const s = String(v).trim();
  if (s === '' || s.toLowerCase() === 'nan' || s.toLowerCase() === 'na') return '';
  return s.toLowerCase();
}

function isBlankLike(v) {
  if (v === null || v === undefined) return true;
  const s = String(v).trim();
  return s === '' || s.toLowerCase() === 'nan' || s.toLowerCase() === 'na';
}

// Parses the Lead_date / Lead Date text as rendered by the gviz CSV export.
// Google's CSV export renders spreadsheet dates in the sheet locale's date format;
// this sheet uses M/D/YYYY (verified against same-row funnel dates during analysis).
// Falls back to ISO (YYYY-MM-DD) and a Date.parse() last resort.
function parseFlexibleDate(raw) {
  if (isBlankLike(raw)) return null;
  const s = String(raw).trim();

  let m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (m) {
    const month = Number(m[1]), day = Number(m[2]), year = Number(m[3]);
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return new Date(Date.UTC(year, month - 1, day));
    }
  }
  m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) {
    return new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  }
  m = s.match(/^(\d{1,2})-([A-Za-z]{3})-(\d{2,4})$/);
  if (m) {
    const monIdx = MONTH_ABBR.findIndex(a => a.toLowerCase() === m[2].toLowerCase());
    if (monIdx >= 0) {
      let year = Number(m[3]);
      if (year < 100) year += 2000;
      return new Date(Date.UTC(year, monIdx, Number(m[1])));
    }
  }
  const d = new Date(s);
  if (!isNaN(d.getTime())) return new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  return null;
}

function formatPct(numerator, denominator) {
  if (!denominator || denominator <= 0) return '-';
  const v = (numerator / denominator) * 100;
  if (!isFinite(v)) return '-';
  return v.toFixed(1) + '%';
}

function formatCount(n) {
  if (n === null || n === undefined) return '-';
  return n.toLocaleString('en-IN');
}
