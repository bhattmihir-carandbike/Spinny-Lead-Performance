let currentData = null;
const CACHE_KEY = 'spinny_dashboard_cache_v1';

function setStatus(kind, text) {
  const dot = document.getElementById('dataStatusDot');
  const label = document.getElementById('dataStatusText');
  dot.className = 'status-dot status-' + kind;
  label.textContent = text;
}

function setLastRefreshText(date, stale) {
  const el = document.getElementById('lastRefreshText');
  if (!date) { el.textContent = 'Never refreshed'; return; }
  const str = date.toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });
  el.textContent = stale ? `Last successful refresh: ${str} (showing cached data)` : `Last refreshed: ${str}`;
}

function showError(message) {
  const banner = document.getElementById('errorBanner');
  banner.textContent = message;
  banner.classList.remove('hidden');
}
function clearError() {
  document.getElementById('errorBanner').classList.add('hidden');
}

function serializeForCache(data) {
  // Grid uses plain objects already, so it's JSON-safe as-is.
  return JSON.stringify({
    grid: data.grid,
    months: data.months,
    cities: data.cities,
    dq: data.dq,
    refreshedAt: data.refreshedAt.toISOString(),
  });
}
function deserializeFromCache(json) {
  const obj = JSON.parse(json);
  obj.refreshedAt = new Date(obj.refreshedAt);
  return obj;
}

async function refresh(isInitial) {
  const overlay = document.getElementById('loadingOverlay');
  const refreshBtn = document.getElementById('refreshBtn');
  const refreshIcon = refreshBtn.querySelector('.btn-icon');
  clearError();
  setStatus('loading', isInitial ? 'Loading…' : 'Refreshing…');
  overlay.classList.remove('hidden');
  refreshBtn.disabled = true;
  refreshIcon.classList.add('spinning');

  try {
    const data = await loadAndProcessData();
    currentData = data;
    document.getElementById('appMain').classList.remove('hidden');
    setStatus('ok', 'Live');
    setLastRefreshText(data.refreshedAt, false);
    try { localStorage.setItem(CACHE_KEY, serializeForCache(data)); } catch (e) { /* storage may be unavailable; non-fatal */ }
    resetExpandCollapseDefaults(data);
    renderFilters(data);
    renderAll(data);
  } catch (err) {
    console.error(err);
    setStatus('error', 'Error');
    showError(
      `Could not refresh data from Google Sheets: ${err.message} ` +
      (currentData ? ' Showing the last successfully loaded data (marked stale).' : '')
    );
    if (!currentData) {
      // try cache
      try {
        const cached = localStorage.getItem(CACHE_KEY);
        if (cached) {
          currentData = deserializeFromCache(cached);
          document.getElementById('appMain').classList.remove('hidden');
          setStatus('stale', 'Stale (cached)');
          setLastRefreshText(currentData.refreshedAt, true);
          resetExpandCollapseDefaults(currentData);
          renderFilters(currentData);
          renderAll(currentData);
        }
      } catch (e2) { /* ignore cache errors */ }
    } else {
      setStatus('stale', 'Stale (last good data)');
    }
  } finally {
    overlay.classList.add('hidden');
    refreshBtn.disabled = false;
    refreshIcon.classList.remove('spinning');
  }
}

function initDqToggle() {
  const toggle = document.getElementById('dqToggle');
  const panel = document.getElementById('dqPanel');
  toggle.addEventListener('click', () => {
    const body = document.getElementById('dqBody');
    body.classList.toggle('hidden');
    panel.classList.toggle('expanded', !body.classList.contains('hidden'));
  });
}

document.addEventListener('DOMContentLoaded', () => {
  initDqToggle();
  document.getElementById('refreshBtn').addEventListener('click', () => refresh(false));
  document.getElementById('resetFiltersBtn').addEventListener('click', () => {
    if (currentData) resetFilters(currentData);
  });
  document.getElementById('expandAllBtn').addEventListener('click', () => {
    if (currentData) expandAllGroups(currentData);
  });
  document.getElementById('collapseAllBtn').addEventListener('click', () => {
    if (currentData) collapseAllGroups(currentData);
  });
  document.querySelectorAll('.mode-btn').forEach(btn => {
    btn.addEventListener('click', () => setReportMode(btn.dataset.mode, currentData));
  });
  window.addEventListener('resize', () => updateMatrixLayout());
  refresh(true);
});
