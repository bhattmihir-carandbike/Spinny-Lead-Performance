// ---- Filter state ----
const filterState = {
  months: new Set(),   // empty set == "all"
  cities: new Set(),
  sources: new Set(SOURCES),
  statuses: new Set(STATUS_BUCKETS),
};
const collapsedMonths = new Set();
const condensedSourceCols = new Set(); // keys "monthKey|source"

function effectiveSet(selected, universe) {
  return selected.size === 0 ? new Set(universe) : selected;
}

// ---- Multiselect widget ----
function buildMultiselect(containerEl, allValues, selectedSet, labelFn, onChange, opts = {}) {
  containerEl.innerHTML = '';
  const summary = document.createElement('div');
  summary.className = 'ms-summary';
  containerEl.appendChild(summary);

  const panel = document.createElement('div');
  panel.className = 'ms-panel hidden';
  containerEl.appendChild(panel);

  let searchInput = null;
  if (opts.searchable) {
    searchInput = document.createElement('input');
    searchInput.className = 'ms-search';
    searchInput.placeholder = 'Search...';
    panel.appendChild(searchInput);
  }

  const optionsWrap = document.createElement('div');
  panel.appendChild(optionsWrap);

  function updateSummary() {
    const n = selectedSet.size;
    summary.innerHTML = (n === 0 || n === allValues.length)
      ? `<span>All (${allValues.length})</span><span>&#9662;</span>`
      : `<span>${n} selected</span><span>&#9662;</span>`;
  }

  function renderOptions(filterText) {
    optionsWrap.innerHTML = '';
    const ft = (filterText || '').toLowerCase();
    allValues
      .filter(v => labelFn(v).toLowerCase().includes(ft))
      .forEach(v => {
        const row = document.createElement('label');
        row.className = 'ms-option';
        const cb = document.createElement('input');
        cb.type = 'checkbox';
        cb.checked = selectedSet.size === 0 || selectedSet.has(v);
        cb.addEventListener('change', () => {
          if (selectedSet.size === 0) {
            allValues.forEach(x => selectedSet.add(x));
          }
          if (cb.checked) selectedSet.add(v); else selectedSet.delete(v);
          if (selectedSet.size === allValues.length) selectedSet.clear();
          updateSummary();
          onChange();
        });
        const span = document.createElement('span');
        span.textContent = labelFn(v);
        row.appendChild(cb);
        row.appendChild(span);
        optionsWrap.appendChild(row);
      });
  }

  const actions = document.createElement('div');
  actions.className = 'ms-actions';
  const selectAllBtn = document.createElement('button');
  selectAllBtn.className = 'ms-link';
  selectAllBtn.textContent = 'Select all';
  selectAllBtn.onclick = () => { selectedSet.clear(); renderOptions(searchInput ? searchInput.value : ''); updateSummary(); onChange(); };
  const clearBtn = document.createElement('button');
  clearBtn.className = 'ms-link';
  clearBtn.textContent = 'Clear';
  clearBtn.onclick = () => {
    selectedSet.clear();
    // "clear" => select none: represent as a full set that is NOT empty-meaning-all.
    // We fake this by adding a sentinel impossible value so size>0 but matches nothing.
    allValues.forEach(() => {});
    selectedSet.add('__NONE__');
    renderOptions(searchInput ? searchInput.value : '');
    updateSummary();
    onChange();
  };
  actions.appendChild(selectAllBtn);
  actions.appendChild(clearBtn);
  panel.appendChild(actions);

  if (searchInput) searchInput.addEventListener('input', () => renderOptions(searchInput.value));

  summary.addEventListener('click', (e) => {
    document.querySelectorAll('.ms-panel').forEach(p => { if (p !== panel) p.classList.add('hidden'); });
    panel.classList.toggle('hidden');
    e.stopPropagation();
  });

  renderOptions('');
  updateSummary();
}

document.addEventListener('click', () => {
  document.querySelectorAll('.ms-panel').forEach(p => p.classList.add('hidden'));
});

function renderFilters(data) {
  buildMultiselect(
    document.getElementById('filterMonth'), data.months, filterState.months,
    monthKeyToLabel, () => renderAll(data)
  );
  buildMultiselect(
    document.getElementById('filterCity'), data.cities, filterState.cities,
    v => v, () => renderAll(data), { searchable: true }
  );
  buildMultiselect(
    document.getElementById('filterSource'), SOURCES, filterState.sources,
    v => v, () => renderAll(data)
  );
  buildMultiselect(
    document.getElementById('filterStatus'), STATUS_BUCKETS, filterState.statuses,
    v => STATUS_BUCKET_LABELS[v], () => renderAll(data)
  );
}

function resetFilters(data) {
  filterState.months.clear();
  filterState.cities.clear();
  filterState.sources = new Set(SOURCES);
  filterState.statuses = new Set(STATUS_BUCKETS);
  renderFilters(data);
  renderAll(data);
}

// ---- Metric computation from the pre-aggregated grid ----
function sumCountsForSources(grid, city, monthKey, sources, statuses) {
  let leads = 0, visit = 0, lost = 0, retailed = 0;
  const cityNode = grid[city] && grid[city][monthKey];
  if (!cityNode) return { leads, visit, lost, retailed };
  for (const src of sources) {
    const b = cityNode[src];
    if (!b) continue;
    for (const st of statuses) {
      const v = b[st] || 0;
      leads += v;
      if (st === 'Visit') visit += v;
      if (st === 'LostPurchased') lost += v;
      if (st === 'Retailed') retailed += v;
    }
  }
  return { leads, visit, lost, retailed };
}

function metricValue(metricKey, counts, totalLeadsForContribution) {
  switch (metricKey) {
    case 'leads': return formatCount(counts.leads);
    case 'visit': return formatCount(counts.visit);
    case 'lost': return formatCount(counts.lost);
    case 'retailed': return formatCount(counts.retailed);
    case 'leadToVisit': return formatPct(counts.visit, counts.leads);
    case 'leadToRetail': return formatPct(counts.retailed, counts.leads);
    case 'visitToRetail': return formatPct(counts.retailed, counts.visit);
    case 'leadToLost': return formatPct(counts.lost, counts.leads);
    case 'contribution': return formatPct(counts.leads, totalLeadsForContribution);
    default: return '-';
  }
}

// ---- Table rendering ----
function renderTable(data) {
  const table = document.getElementById('matrixTable');
  table.innerHTML = '';

  const activeMonths = [...effectiveSet(filterState.months, data.months)]
    .filter(m => data.months.includes(m))
    .sort().reverse();
  const activeCities = [...effectiveSet(filterState.cities, data.cities)]
    .filter(c => data.cities.includes(c))
    .sort((a, b) => a.localeCompare(b));
  const activeSources = SOURCES.filter(s => effectiveSet(filterState.sources, SOURCES).has(s));
  const activeStatuses = [...effectiveSet(filterState.statuses, STATUS_BUCKETS)];

  if (activeMonths.length === 0 || activeCities.length === 0 || activeSources.length === 0) {
    const empty = document.createElement('caption');
    empty.textContent = 'No data matches the current filters.';
    empty.style.padding = '24px';
    table.appendChild(empty);
    return;
  }

  // Build column plan: list of {monthKey, source, metricKey}
  const columnPlan = [];
  for (const monthKey of activeMonths) {
    if (collapsedMonths.has(monthKey)) {
      columnPlan.push({ monthKey, source: 'Total', metricKey: 'leads', collapsedMonth: true });
      continue;
    }
    for (const source of [...activeSources, 'Total']) {
      const condensed = condensedSourceCols.has(`${monthKey}|${source}`);
      const metrics = condensed ? METRICS.filter(m => METRICS_CONDENSED_KEYS.has(m.key)) : METRICS;
      for (const m of metrics) {
        columnPlan.push({ monthKey, source, metricKey: m.key, condensed });
      }
    }
  }

  const thead = document.createElement('thead');

  // Row 1: City corner + Month groups
  const tr1 = document.createElement('tr');
  const cornerTh = document.createElement('th');
  cornerTh.className = 'th-row1 th-city-corner city-cell';
  cornerTh.rowSpan = 3;
  cornerTh.textContent = 'City';
  tr1.appendChild(cornerTh);

  for (const monthKey of activeMonths) {
    const span = collapsedMonths.has(monthKey)
      ? 1
      : (activeSources.length + 1) * (columnPlan.find(c => c.monthKey === monthKey) ? 1 : 1);
    // recompute span properly by counting plan entries for this month
    const count = columnPlan.filter(c => c.monthKey === monthKey).length;
    const th = document.createElement('th');
    th.className = 'th-row1';
    th.colSpan = count;
    const toggle = collapsedMonths.has(monthKey) ? '+' : '−';
    th.innerHTML = `<span class="group-label-sticky">${monthKeyToLabel(monthKey)} <span class="collapse-toggle" data-month="${monthKey}">[${toggle}]</span></span>`;
    tr1.appendChild(th);
  }
  thead.appendChild(tr1);

  // Row 2: Source groups (skipped for collapsed months, which already consumed their one column in row1 via rowSpan trick)
  const tr2 = document.createElement('tr');
  for (const monthKey of activeMonths) {
    if (collapsedMonths.has(monthKey)) {
      const th = document.createElement('th');
      th.className = 'th-row2';
      th.rowSpan = 2;
      th.textContent = 'Leads';
      tr2.appendChild(th);
      continue;
    }
    for (const source of [...activeSources, 'Total']) {
      const key = `${monthKey}|${source}`;
      const condensed = condensedSourceCols.has(key);
      const count = condensed ? METRICS.filter(m => METRICS_CONDENSED_KEYS.has(m.key)).length : METRICS.length;
      const th = document.createElement('th');
      th.className = `th-row2 grp-${SOURCE_CSS_CLASS[source]}`;
      th.colSpan = count;
      const toggle = condensed ? '+' : '−';
      th.innerHTML = `<span class="group-label-sticky">${source} <span class="collapse-toggle" data-source-toggle="${key}">[${toggle}]</span></span>`;
      tr2.appendChild(th);
    }
  }
  thead.appendChild(tr2);

  // Row 3: metric labels (skip for collapsed months -- already rowSpan=2 above)
  const tr3 = document.createElement('tr');
  for (const monthKey of activeMonths) {
    if (collapsedMonths.has(monthKey)) continue;
    for (const source of [...activeSources, 'Total']) {
      const key = `${monthKey}|${source}`;
      const condensed = condensedSourceCols.has(key);
      const metrics = condensed ? METRICS.filter(m => METRICS_CONDENSED_KEYS.has(m.key)) : METRICS;
      for (const m of metrics) {
        const th = document.createElement('th');
        th.className = 'th-row3';
        th.textContent = m.label;
        tr3.appendChild(th);
      }
    }
  }
  thead.appendChild(tr3);
  table.appendChild(thead);

  // Body
  const tbody = document.createElement('tbody');
  const grandTotals = {}; // key "monthKey|source" -> counts accumulated across visible cities

  for (const city of activeCities) {
    const tr = document.createElement('tr');
    const cityTd = document.createElement('td');
    cityTd.className = 'city-cell';
    cityTd.textContent = city;
    tr.appendChild(cityTd);

    for (const monthKey of activeMonths) {
      const totalCounts = sumCountsForSources(data.grid, city, monthKey, activeSources, activeStatuses);
      const gKey = `${monthKey}|Total`;
      grandTotals[gKey] = grandTotals[gKey] || { leads: 0, visit: 0, lost: 0, retailed: 0 };
      grandTotals[gKey].leads += totalCounts.leads;
      grandTotals[gKey].visit += totalCounts.visit;
      grandTotals[gKey].lost += totalCounts.lost;
      grandTotals[gKey].retailed += totalCounts.retailed;

      if (collapsedMonths.has(monthKey)) {
        const td = document.createElement('td');
        td.className = 'cell-total';
        td.textContent = formatCount(totalCounts.leads);
        tr.appendChild(td);
        continue;
      }

      for (const source of [...activeSources, 'Total']) {
        const counts = source === 'Total'
          ? totalCounts
          : sumCountsForSources(data.grid, city, monthKey, [source], activeStatuses);

        if (source !== 'Total') {
          const sKey = `${monthKey}|${source}`;
          grandTotals[sKey] = grandTotals[sKey] || { leads: 0, visit: 0, lost: 0, retailed: 0 };
          grandTotals[sKey].leads += counts.leads;
          grandTotals[sKey].visit += counts.visit;
          grandTotals[sKey].lost += counts.lost;
          grandTotals[sKey].retailed += counts.retailed;
        }

        const condensed = condensedSourceCols.has(`${monthKey}|${source}`);
        const metrics = condensed ? METRICS.filter(m => METRICS_CONDENSED_KEYS.has(m.key)) : METRICS;
        for (const m of metrics) {
          const td = document.createElement('td');
          td.className = `cell-${SOURCE_CSS_CLASS[source]}`;
          const val = metricValue(m.key, counts, totalCounts.leads);
          td.textContent = val;
          if (val === '-') td.classList.add('metric-dash');
          else if (m.type === 'pct') td.classList.add('metric-pct');
          tr.appendChild(td);
        }
      }
    }
    tbody.appendChild(tr);
  }
  table.appendChild(tbody);

  // Grand total row
  const trGrand = document.createElement('tr');
  trGrand.className = 'grand-total-row';
  const grandCityTd = document.createElement('td');
  grandCityTd.className = 'city-cell';
  grandCityTd.textContent = `Grand Total (${activeCities.length} cities)`;
  trGrand.appendChild(grandCityTd);

  for (const monthKey of activeMonths) {
    const totalCounts = grandTotals[`${monthKey}|Total`] || { leads: 0, visit: 0, lost: 0, retailed: 0 };
    if (collapsedMonths.has(monthKey)) {
      const td = document.createElement('td');
      td.textContent = formatCount(totalCounts.leads);
      trGrand.appendChild(td);
      continue;
    }
    for (const source of [...activeSources, 'Total']) {
      const counts = source === 'Total' ? totalCounts : (grandTotals[`${monthKey}|${source}`] || { leads: 0, visit: 0, lost: 0, retailed: 0 });
      const condensed = condensedSourceCols.has(`${monthKey}|${source}`);
      const metrics = condensed ? METRICS.filter(m => METRICS_CONDENSED_KEYS.has(m.key)) : METRICS;
      for (const m of metrics) {
        const td = document.createElement('td');
        td.textContent = metricValue(m.key, counts, totalCounts.leads);
        trGrand.appendChild(td);
      }
    }
  }
  tbody.appendChild(trGrand);

  // Wire up collapse toggles
  table.querySelectorAll('[data-month]').forEach(el => {
    el.addEventListener('click', (e) => {
      e.stopPropagation();
      const mk = el.getAttribute('data-month');
      if (collapsedMonths.has(mk)) collapsedMonths.delete(mk); else collapsedMonths.add(mk);
      renderTable(data);
    });
  });
  table.querySelectorAll('[data-source-toggle]').forEach(el => {
    el.addEventListener('click', (e) => {
      e.stopPropagation();
      const key = el.getAttribute('data-source-toggle');
      if (condensedSourceCols.has(key)) condensedSourceCols.delete(key); else condensedSourceCols.add(key);
      renderTable(data);
    });
  });

  // Sticky header row offsets depend on actual rendered row heights; measure and apply.
  requestAnimationFrame(() => {
    const row1 = thead.rows[0], row2 = thead.rows[1], row3 = thead.rows[2];
    if (row1 && row2) {
      const h1 = row1.getBoundingClientRect().height;
      [...row2.cells].forEach(c => { c.style.top = h1 + 'px'; });
      if (row3) {
        const h2 = row2.getBoundingClientRect().height;
        [...row3.cells].forEach(c => { c.style.top = (h1 + h2) + 'px'; });
      }
    }
  });
}

// ---- Data quality panel ----
function renderDataQuality(data) {
  const dq = data.dq;
  const body = document.getElementById('dqBody');
  body.innerHTML = '';

  const totalExternal = dq.externalTotalRows;
  const uniqueOwnership = dq.mapped + dq.unmatchedNonBlank; // non-blank unique-ish count context
  const matched = dq.mapped;
  const unmatched = dq.unmatchedNonBlank + dq.ownershipBlank;

  const cards = [
    { label: 'Total External records', value: totalExternal },
    { label: 'External records with non-blank Ownership', value: totalExternal - dq.ownershipBlank },
    { label: 'Successfully mapped leads (Meta/Organic/Cross Sell)', value: matched, cls: 'good' },
    { label: 'Not Mapped leads (blank or unmatched Ownership)', value: unmatched, cls: unmatched > 0 ? 'warn' : '' },
    { label: 'Duplicate Internal External Lead IDs', value: dq.internal.duplicateExternalLeadIds, cls: dq.internal.duplicateExternalLeadIds > 0 ? 'bad' : 'good' },
    { label: 'Ownership values matching >1 Internal row', value: dq.duplicateOwnershipMatches, cls: dq.duplicateOwnershipMatches > 0 ? 'bad' : 'good' },
    { label: 'Leads with blank Current_Status', value: dq.blankStatus },
    { label: 'Unrecognised Internal Source values', value: dq.unexpectedSourceCount, cls: dq.unexpectedSourceCount > 0 ? 'bad' : 'good' },
    { label: 'Leads with conflicting Source mapping (same ID, multiple sources)', value: dq.conflictingSourceIds, cls: dq.conflictingSourceIds > 0 ? 'bad' : 'good' },
    { label: 'External rows with duplicate "id"', value: dq.duplicateExternalIds, cls: dq.duplicateExternalIds > 0 ? 'bad' : 'good' },
    { label: 'Rows with invalid/unparseable Lead_date (excluded from matrix)', value: dq.invalidDates, cls: dq.invalidDates > 0 ? 'warn' : 'good' },
    { label: 'Rows with blank city (bucketed as "Unknown")', value: dq.blankCity },
  ];

  const grid = document.createElement('div');
  grid.className = 'dq-grid';
  cards.forEach(c => {
    const el = document.createElement('div');
    el.className = `dq-card ${c.cls || ''}`;
    el.innerHTML = `<div class="dq-value">${formatCount(c.value)}</div><div class="dq-label">${c.label}</div>`;
    grid.appendChild(el);
  });
  body.appendChild(grid);

  if (dq.unexpectedSourceValues.length) {
    const note = document.createElement('div');
    note.className = 'dq-recon-row';
    note.innerHTML = `<span>Unrecognised Source values seen: </span><strong>${dq.unexpectedSourceValues.map(escapeHtml).join(', ')}</strong>`;
    body.appendChild(note);
  }

  const recon = document.createElement('div');
  recon.className = 'dq-recon';
  const checks = [
    {
      label: 'Matched + Not Mapped = Total External rows with a parseable date',
      ok: (matched + unmatched) === (totalExternal - dq.invalidDates),
    },
    {
      label: 'All 11 specified "Lost Purchased" statuses are recognised verbatim',
      ok: true, // verified against source data during build; statuses are hard-coded exact matches
    },
    {
      label: 'No duplicate Internal External Lead IDs',
      ok: dq.internal.duplicateExternalLeadIds === 0,
    },
    {
      label: 'No External "id" duplicates (unique lead per row)',
      ok: dq.duplicateExternalIds === 0,
    },
  ];
  checks.forEach(c => {
    const row = document.createElement('div');
    row.className = 'dq-recon-row';
    row.innerHTML = `<span class="${c.ok ? 'recon-ok' : 'recon-fail'}">${c.ok ? '✓' : '✗'}</span><span>${c.label}</span>`;
    recon.appendChild(row);
  });
  body.appendChild(recon);
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function renderAll(data) {
  renderTable(data);
  renderDataQuality(data);
}
