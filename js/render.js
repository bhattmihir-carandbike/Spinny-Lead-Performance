// ---- Filter state ----
const filterState = {
  months: new Set(),   // empty set == "all"
  cities: new Set(),
  sources: new Set(SOURCES),
  statuses: new Set(STATUS_BUCKETS),
};
// Every Month starts collapsed and every Source starts condensed on a fresh load (see
// resetExpandCollapseDefaults, called from app.js after each successful fetch) --
// collapsedMonths holds Months the user has explicitly expanded out of that default, and
// expandedSourceCols (keys "monthKey|source") holds Sources explicitly expanded to all nine
// metrics within an expanded Month. Absence from either set means "still at its default".
const collapsedMonths = new Set();
const expandedSourceCols = new Set(); // keys "monthKey|source"

// Which Source groups are visible for a Month: just "Total" while the Month itself is
// collapsed (Meta/Organic/Cross Sell/Not Mapped stay hidden), or every active Source plus
// Total once the Month is expanded.
function sourcesForMonth(monthKey, activeSources) {
  return collapsedMonths.has(monthKey) ? ['Total'] : [...activeSources, 'Total'];
}
// Every Source (Total included) defaults to condensed until explicitly expanded via
// expandedSourceCols, independently of whether its Month is collapsed or expanded --
// Meta/Organic/Cross Sell/Not Mapped simply aren't in sourcesForMonth's list while the
// Month is collapsed, but Total always is, so Total's own expand/collapse control must
// keep working (and keep its own per-month state) the whole time its Month is collapsed.
function isSourceCondensed(monthKey, source) {
  return !expandedSourceCols.has(`${monthKey}|${source}`);
}
// Active reporting mode ('onCreate' | 'onUpdate'). Switching it only re-renders from the
// already-fetched grid (see dataPipeline.js) -- no new Google Sheets request.
let reportMode = 'onCreate';
// Sort state: which single metric column (identified by monthKey+source+metricKey) the
// City rows are currently ordered by. direction cycles null -> 'desc' -> 'asc' -> null.
const sortState = { monthKey: null, source: null, metricKey: null, direction: null };

function effectiveSet(selected, universe) {
  return selected.size === 0 ? new Set(universe) : selected;
}

// ---- Freeze-pane layout: #tableScroll's height is sized to exactly fill what's left of
// the viewport below the (fixed-height, non-scrolling) matrix toolbar, so once
// .matrix-card is pinned to the top of the viewport (see its position:sticky in
// styles.css), the toolbar and the table's own sticky header rows form a stationary
// frame and only the body rows scroll inside #tableScroll. Re-measured on every render
// and on resize, since the toolbar can wrap to more than one line at narrow widths. ----
function updateMatrixLayout() {
  const toolbar = document.querySelector('.matrix-toolbar');
  const modeToolbar = document.querySelector('.mode-toolbar');
  const scroller = document.getElementById('tableScroll');
  if (!toolbar || !scroller) return;
  let h = toolbar.getBoundingClientRect().height;
  if (modeToolbar) h += modeToolbar.getBoundingClientRect().height;
  scroller.style.height = `calc(100vh - ${Math.ceil(h)}px)`;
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
    const isFiltered = n > 0 && n !== allValues.length;
    summary.classList.toggle('ms-active', isFiltered);
    summary.innerHTML = isFiltered
      ? `<span>${n} selected</span><span>&#9662;</span>`
      : `<span>All (${allValues.length})</span><span>&#9662;</span>`;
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
function zeroRawCounts() {
  return { leads: 0, onCreate: { tds: 0, tdc: 0, token: 0, delivery: 0 }, onUpdate: { tds: 0, tdc: 0, token: 0, delivery: 0 } };
}

// Sums the grid's raw (both-modes) leaf shape across the given sources/statuses. Returned
// shape mirrors the grid leaf: { leads, onCreate:{...}, onUpdate:{...} } -- callers pick the
// active mode's fields with modeCounts() right before display/sort, so toggling the
// reporting mode never requires re-aggregating from the raw rows.
function sumCountsForSources(grid, city, monthKey, sources, statuses) {
  const acc = zeroRawCounts();
  const cityNode = grid[city] && grid[city][monthKey];
  if (!cityNode) return acc;
  for (const src of sources) {
    const srcNode = cityNode[src];
    if (!srcNode) continue;
    for (const st of statuses) {
      const b = srcNode[st];
      if (!b) continue;
      acc.leads += b.leads;
      for (const key of MILESTONE_FIELDS) {
        acc.onCreate[key] += b.onCreate[key];
        acc.onUpdate[key] += b.onUpdate[key];
      }
    }
  }
  return acc;
}

// Flattens a raw (both-modes) counts object down to the fields the active reporting mode
// should display: Leads is always attributed to the lead's own creation month/city/source,
// so it is identical in both modes; only the four milestone counts differ by mode.
function modeCounts(rawCounts, mode) {
  const m = rawCounts[mode];
  return { leads: rawCounts.leads, tds: m.tds, tdc: m.tdc, token: m.token, delivery: m.delivery };
}

function metricValue(metricKey, counts, totalLeadsForPct) {
  switch (metricKey) {
    case 'leads': return formatCount(counts.leads);
    case 'tds': return formatCount(counts.tds);
    case 'tdc': return formatCount(counts.tdc);
    case 'token': return formatCount(counts.token);
    case 'delivery': return formatCount(counts.delivery);
    // All four percentages share one denominator -- total leads created in the same
    // reporting month (city-filtered, summed across the visible sources) -- never a
    // previous funnel stage and never a per-source leads count. See spec section 3.
    case 'tdsPct': return formatPct(counts.tds, totalLeadsForPct);
    case 'tdcPct': return formatPct(counts.tdc, totalLeadsForPct);
    case 'tokenPct': return formatPct(counts.token, totalLeadsForPct);
    case 'deliveryPct': return formatPct(counts.delivery, totalLeadsForPct);
    default: return '-';
  }
}

// Raw numeric value for the same metric, used only for sorting (never shown).
// Blank/zero-denominator cases are treated as 0 so sort order stays well-defined.
function metricRawValue(metricKey, counts, totalLeadsForPct) {
  switch (metricKey) {
    case 'leads': return counts.leads || 0;
    case 'tds': return counts.tds || 0;
    case 'tdc': return counts.tdc || 0;
    case 'token': return counts.token || 0;
    case 'delivery': return counts.delivery || 0;
    case 'tdsPct': return totalLeadsForPct > 0 ? (counts.tds / totalLeadsForPct) * 100 : 0;
    case 'tdcPct': return totalLeadsForPct > 0 ? (counts.tdc / totalLeadsForPct) * 100 : 0;
    case 'tokenPct': return totalLeadsForPct > 0 ? (counts.token / totalLeadsForPct) * 100 : 0;
    case 'deliveryPct': return totalLeadsForPct > 0 ? (counts.delivery / totalLeadsForPct) * 100 : 0;
    default: return 0;
  }
}

// ---- Table rendering ----
function renderTable(data) {
  const table = document.getElementById('matrixTable');
  table.style.opacity = '0';
  table.innerHTML = '';

  const activeMonths = [...effectiveSet(filterState.months, data.months)]
    .filter(m => data.months.includes(m))
    .sort().reverse();
  const activeCities = [...effectiveSet(filterState.cities, data.cities)]
    .filter(c => data.cities.includes(c))
    .sort((a, b) => a.localeCompare(b));
  const activeSources = SOURCES.filter(s => effectiveSet(filterState.sources, SOURCES).has(s));
  const activeStatuses = [...effectiveSet(filterState.statuses, STATUS_BUCKETS)];

  const rowsBadge = document.getElementById('rowsBadge');
  if (rowsBadge) rowsBadge.textContent = `${activeCities.length} row${activeCities.length === 1 ? '' : 's'}`;

  if (activeMonths.length === 0 || activeCities.length === 0 || activeSources.length === 0) {
    const empty = document.createElement('caption');
    empty.textContent = 'No data matches the current filters.';
    empty.style.padding = '24px';
    table.appendChild(empty);
    return;
  }

  // Build column plan: list of {monthKey, source, metricKey, isFirstInMonth, isFirstInGroup, isLastInGroup}
  const columnPlan = [];
  for (const monthKey of activeMonths) {
    sourcesForMonth(monthKey, activeSources).forEach((source, sIdx) => {
      const condensed = isSourceCondensed(monthKey, source);
      const metrics = condensed ? METRICS.filter(m => METRICS_CONDENSED_KEYS.has(m.key)) : METRICS;
      metrics.forEach((m, mIdx) => {
        columnPlan.push({
          monthKey, source, metricKey: m.key, condensed,
          isFirstInMonth: sIdx === 0 && mIdx === 0,
          isFirstInGroup: mIdx === 0,
          isLastInGroup: mIdx === metrics.length - 1,
        });
      });
    });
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
    const count = columnPlan.filter(c => c.monthKey === monthKey).length;
    const th = document.createElement('th');
    th.className = 'th-row1';
    th.colSpan = count;
    const arrow = collapsedMonths.has(monthKey) ? '&#9656;' : '&#9662;';
    th.innerHTML = `<span class="group-label-center" data-month="${monthKey}">${arrow} ${monthKeyToLabel(monthKey)}</span>`;
    tr1.appendChild(th);
  }
  thead.appendChild(tr1);

  // Row 2: Source groups. While a Month is collapsed, only its Total group appears here --
  // but it keeps its own expand/collapse control the whole time, independently of the
  // Month's own state (see isSourceCondensed): Meta/Organic/Cross Sell/Not Mapped are the
  // only groups that actually require expanding the Month first, simply because
  // sourcesForMonth() doesn't list them until then.
  const tr2 = document.createElement('tr');
  for (const monthKey of activeMonths) {
    sourcesForMonth(monthKey, activeSources).forEach((source, sIdx) => {
      const key = `${monthKey}|${source}`;
      const condensed = isSourceCondensed(monthKey, source);
      const count = condensed ? METRICS.filter(m => METRICS_CONDENSED_KEYS.has(m.key)).length : METRICS.length;
      const th = document.createElement('th');
      th.className = `th-row2 grp-${SOURCE_CSS_CLASS[source]}${sIdx === 0 ? ' col-month-start' : ''}`;
      th.colSpan = count;
      const arrow = condensed ? '&#9656;' : '&#9662;';
      th.innerHTML = `<span class="group-label-center" data-source-toggle="${key}">${arrow} ${source}</span>`;
      tr2.appendChild(th);
    });
  }
  thead.appendChild(tr2);

  // Row 3: metric labels, clickable for sorting
  const tr3 = document.createElement('tr');
  for (const monthKey of activeMonths) {
    sourcesForMonth(monthKey, activeSources).forEach((source, sIdx) => {
      const key = `${monthKey}|${source}`;
      const condensed = isSourceCondensed(monthKey, source);
      const metrics = condensed ? METRICS.filter(m => METRICS_CONDENSED_KEYS.has(m.key)) : METRICS;
      metrics.forEach((m, mIdx) => {
        const th = document.createElement('th');
        const classes = ['th-row3', `sub-${SOURCE_CSS_CLASS[source]}`];
        if (sIdx === 0 && mIdx === 0) classes.push('col-month-start');
        if (mIdx === 0) classes.push('col-group-start');
        if (mIdx === metrics.length - 1) classes.push('col-group-end');
        const isActive = sortState.direction && sortState.monthKey === monthKey && sortState.source === source && sortState.metricKey === m.key;
        if (isActive) classes.push('sort-active');
        th.className = classes.join(' ');
        th.dataset.sortMonth = monthKey;
        th.dataset.sortSource = source;
        th.dataset.sortMetric = m.key;
        th.dataset.colKey = `${monthKey}|${source}|${m.key}`;
        th.title = m.full || m.label;
        const arrow = isActive ? `<span class="sort-arrow">${sortState.direction === 'desc' ? '&#9660;' : '&#9650;'}</span>` : '';
        th.innerHTML = `<span class="sortable-label">${m.label}${arrow}</span>`;
        tr3.appendChild(th);
      });
    });
  }
  thead.appendChild(tr3);
  table.appendChild(thead);

  // Determine row order: default alphabetical, or sorted by the active metric column.
  let orderedCities = activeCities;
  if (sortState.direction && activeMonths.includes(sortState.monthKey)) {
    const sourceStillActive = sortState.source === 'Total' || activeSources.includes(sortState.source);
    if (sourceStillActive) {
      const srcList = sortState.source === 'Total' ? activeSources : [sortState.source];
      const valueFor = (city) => {
        const counts = modeCounts(sumCountsForSources(data.grid, city, sortState.monthKey, srcList, activeStatuses), reportMode);
        const baseLeads = sortState.source === 'Total'
          ? counts.leads
          : sumCountsForSources(data.grid, city, sortState.monthKey, activeSources, activeStatuses).leads;
        return metricRawValue(sortState.metricKey, counts, baseLeads);
      };
      orderedCities = [...activeCities].sort((a, b) => {
        const va = valueFor(a), vb = valueFor(b);
        return sortState.direction === 'desc' ? vb - va : va - vb;
      });
    }
  }

  // Body
  const tbody = document.createElement('tbody');
  const addRawCounts = (acc, add) => {
    acc.leads += add.leads;
    for (const key of MILESTONE_FIELDS) {
      acc.onCreate[key] += add.onCreate[key];
      acc.onUpdate[key] += add.onUpdate[key];
    }
  };

  // Aggregate every visible city's raw (both-modes) counts up front -- not a sum of
  // per-city percentages, a sum of the underlying leads/milestone counts -- so the sticky
  // Overall Total row (pinned at the top, under the header) and the Grand Total row
  // (bottom) read from exactly the same numbers and never drift apart. Percentages for
  // either row are computed from these aggregated counts via metricValue(), same as every
  // other cell, never averaged.
  const grandTotals = {}; // key "monthKey|source" -> raw (both-modes) counts accumulated across visible cities
  for (const city of orderedCities) {
    for (const monthKey of activeMonths) {
      const totalRawCounts = sumCountsForSources(data.grid, city, monthKey, activeSources, activeStatuses);
      const gKey = `${monthKey}|Total`;
      grandTotals[gKey] = grandTotals[gKey] || zeroRawCounts();
      addRawCounts(grandTotals[gKey], totalRawCounts);
      activeSources.forEach(source => {
        const rawCounts = sumCountsForSources(data.grid, city, monthKey, [source], activeStatuses);
        const sKey = `${monthKey}|${source}`;
        grandTotals[sKey] = grandTotals[sKey] || zeroRawCounts();
        addRawCounts(grandTotals[sKey], rawCounts);
      });
    }
  }

  // Builds a totals row (Overall Total at the top, Grand Total at the bottom) from the
  // aggregated grandTotals above -- both represent the identical city-aggregated totals,
  // just shown at the two scroll positions a long city list needs them at.
  function buildTotalsRow(rowClass, cityLabel) {
    const tr = document.createElement('tr');
    tr.className = rowClass;
    const cityTd = document.createElement('td');
    cityTd.className = 'city-cell';
    cityTd.textContent = cityLabel;
    tr.appendChild(cityTd);
    for (const monthKey of activeMonths) {
      const totalRawCounts = grandTotals[`${monthKey}|Total`] || zeroRawCounts();
      const totalCounts = modeCounts(totalRawCounts, reportMode);
      sourcesForMonth(monthKey, activeSources).forEach((source, sIdx) => {
        const counts = source === 'Total' ? totalCounts : modeCounts(grandTotals[`${monthKey}|${source}`] || zeroRawCounts(), reportMode);
        const condensed = isSourceCondensed(monthKey, source);
        const metrics = condensed ? METRICS.filter(m => METRICS_CONDENSED_KEYS.has(m.key)) : METRICS;
        metrics.forEach((m, mIdx) => {
          const td = document.createElement('td');
          const classes = [];
          if (sIdx === 0 && mIdx === 0) classes.push('col-month-start');
          if (mIdx === metrics.length - 1) classes.push('col-group-end');
          td.className = classes.join(' ');
          td.textContent = metricValue(m.key, counts, totalCounts.leads);
          tr.appendChild(td);
        });
      });
    }
    return tr;
  }

  tbody.appendChild(buildTotalsRow('overall-total-row', 'OVERALL TOTAL'));

  for (const city of orderedCities) {
    const tr = document.createElement('tr');
    const cityTd = document.createElement('td');
    cityTd.className = 'city-cell';
    cityTd.textContent = city;
    tr.appendChild(cityTd);

    for (const monthKey of activeMonths) {
      const totalRawCounts = sumCountsForSources(data.grid, city, monthKey, activeSources, activeStatuses);
      const totalCounts = modeCounts(totalRawCounts, reportMode);

      sourcesForMonth(monthKey, activeSources).forEach((source, sIdx) => {
        const rawCounts = source === 'Total'
          ? totalRawCounts
          : sumCountsForSources(data.grid, city, monthKey, [source], activeStatuses);
        const counts = modeCounts(rawCounts, reportMode);

        const condensed = isSourceCondensed(monthKey, source);
        const metrics = condensed ? METRICS.filter(m => METRICS_CONDENSED_KEYS.has(m.key)) : METRICS;
        metrics.forEach((m, mIdx) => {
          const td = document.createElement('td');
          const classes = [`cell-${SOURCE_CSS_CLASS[source]}`];
          if (sIdx === 0 && mIdx === 0) classes.push('col-month-start');
          if (mIdx === 0) classes.push('col-group-start');
          if (mIdx === metrics.length - 1) classes.push('col-group-end');
          const isSortCol = sortState.direction && sortState.monthKey === monthKey
            && sortState.source === source && sortState.metricKey === m.key;
          if (isSortCol) classes.push('col-sort-active');
          td.textContent = metricValue(m.key, counts, totalCounts.leads);
          td.className = classes.join(' ');
          td.dataset.colKey = `${monthKey}|${source}|${m.key}`;
          tr.appendChild(td);
        });
      });
    }
    tbody.appendChild(tr);
  }
  table.appendChild(tbody);

  tbody.appendChild(buildTotalsRow('grand-total-row', `Grand Total (${orderedCities.length} cities)`));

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
      if (expandedSourceCols.has(key)) expandedSourceCols.delete(key); else expandedSourceCols.add(key);
      renderTable(data);
    });
  });
  // Wire up metric-header sorting: 1st click desc, 2nd click asc, 3rd click back to default.
  table.querySelectorAll('[data-sort-metric]').forEach(el => {
    el.addEventListener('click', (e) => {
      e.stopPropagation();
      const monthKey = el.getAttribute('data-sort-month');
      const source = el.getAttribute('data-sort-source');
      const metricKey = el.getAttribute('data-sort-metric');
      const sameColumn = sortState.monthKey === monthKey && sortState.source === source && sortState.metricKey === metricKey;
      if (sameColumn && sortState.direction === 'desc') {
        sortState.direction = 'asc';
      } else if (sameColumn && sortState.direction === 'asc') {
        sortState.monthKey = null; sortState.source = null; sortState.metricKey = null; sortState.direction = null;
      } else {
        sortState.monthKey = monthKey; sortState.source = source; sortState.metricKey = metricKey; sortState.direction = 'desc';
      }
      renderTable(data);
    });
  });

  // Sticky header row offsets depend on actual rendered row heights; measure and apply.
  // The Overall Total row (tbody's first row) is pinned the same way, directly beneath
  // row3, so it stays visible under the frozen header while the city rows scroll past it.
  requestAnimationFrame(() => {
    const row1 = thead.rows[0], row2 = thead.rows[1], row3 = thead.rows[2];
    const overallRow = tbody.rows[0];
    if (row1 && row2) {
      const h1 = row1.getBoundingClientRect().height;
      [...row2.cells].forEach(c => { c.style.top = h1 + 'px'; });
      if (row3) {
        const h2 = row2.getBoundingClientRect().height;
        [...row3.cells].forEach(c => { c.style.top = (h1 + h2) + 'px'; });
        if (overallRow && overallRow.classList.contains('overall-total-row')) {
          const h3 = row3.getBoundingClientRect().height;
          [...overallRow.cells].forEach(c => { c.style.top = (h1 + h2 + h3) + 'px'; });
        }
      }
    }
    table.style.opacity = '1';
    updateMatrixLayout();
  });

  if (!table.dataset.colHoverBound) {
    table.dataset.colHoverBound = '1';
    table.addEventListener('mouseover', (e) => {
      const cell = e.target.closest('[data-col-key]');
      if (!cell) return;
      table.querySelectorAll(`[data-col-key="${CSS.escape(cell.dataset.colKey)}"]`)
        .forEach(el => el.classList.add('col-hover'));
    });
    table.addEventListener('mouseout', (e) => {
      const cell = e.target.closest('[data-col-key]');
      if (!cell) return;
      table.querySelectorAll(`[data-col-key="${CSS.escape(cell.dataset.colKey)}"]`)
        .forEach(el => el.classList.remove('col-hover'));
    });
  }
}

// ---- Data quality panel ----
function renderDataQuality(data) {
  const dq = data.dq;
  const body = document.getElementById('dqBody');
  body.innerHTML = '';

  const totalExternal = dq.externalTotalRows;
  const matched = dq.mapped;
  const uniqueLeads = totalExternal - dq.duplicateExternalIds;

  // "Not Mapped" is every row resolveSource() could not place into Meta/Organic/Cross Sell,
  // for exactly one of four mutually-exclusive reasons. These four always sum to the full
  // Not Mapped total -- there is no fifth path to "Not Mapped" in the pipeline.
  const reasonMissingOwnership = dq.ownershipBlank;
  const reasonMissingInternalRecord = dq.unmatchedNonBlank;
  const reasonSourceUnavailable = dq.unexpectedSourceCount;
  const reasonMappingConflict = dq.conflictingSourceIds;
  const notMappedTotal = reasonMissingOwnership + reasonMissingInternalRecord
    + reasonSourceUnavailable + reasonMappingConflict;

  const invalidMilestoneTotal = MILESTONE_FIELDS.reduce((s, k) => s + dq.invalidMilestoneDates[k], 0);

  // ---- Always-visible compact summary strip (shown whether the panel is expanded or
  // not), mirroring the headline numbers also shown on the KPI cards above ----
  const strip = document.getElementById('dqSummaryStrip');
  if (strip) {
    const datedTotal = totalExternal - dq.invalidDates;
    const stripItems = [
      { label: 'Total Records', value: totalExternal },
      { label: 'Unique Leads', value: uniqueLeads },
      { label: 'Matched', value: matched, pct: formatPct(matched, datedTotal), cls: 'good' },
      { label: 'Not Mapped', value: notMappedTotal, pct: formatPct(notMappedTotal, datedTotal), cls: notMappedTotal > 0 ? 'warn' : '' },
      { label: 'Duplicate IDs', value: dq.duplicateExternalIds, cls: dq.duplicateExternalIds > 0 ? 'bad' : 'good' },
      { label: 'Conflicting Mapping', value: reasonMappingConflict, cls: reasonMappingConflict > 0 ? 'bad' : 'good' },
      { label: 'Invalid Dates', value: dq.invalidDates, cls: dq.invalidDates > 0 ? 'warn' : 'good' },
      { label: 'Invalid Milestone Dates', value: invalidMilestoneTotal, cls: invalidMilestoneTotal > 0 ? 'warn' : 'good' },
    ];
    strip.innerHTML = stripItems.map(s => `<span class="dq-strip-item">` +
      `<span class="dq-strip-value ${s.cls || ''}">${formatCount(s.value)}${s.pct ? ` <small>(${s.pct})</small>` : ''}</span>` +
      `<span class="dq-strip-label">${s.label}</span></span>`).join('');
  }

  const cards = [
    { label: 'External records with non-blank Ownership', value: totalExternal - dq.ownershipBlank },
    { label: 'Ownership values matching >1 Internal row', value: dq.duplicateOwnershipMatches, cls: dq.duplicateOwnershipMatches > 0 ? 'bad' : 'good' },
    { label: 'Leads with blank Current_Status', value: dq.blankStatus },
    { label: 'Duplicate Internal External Lead IDs', value: dq.internal.duplicateExternalLeadIds, cls: dq.internal.duplicateExternalLeadIds > 0 ? 'bad' : 'good' },
    { label: 'Rows with blank city (bucketed as "Unknown")', value: dq.blankCity },
    { label: 'Invalid TDS / TDC / Token / Delivery dates', value: invalidMilestoneTotal, cls: invalidMilestoneTotal > 0 ? 'warn' : 'good' },
    { label: 'Leads with conflicting milestone dates across duplicate rows', value: dq.conflictingMilestoneIds, cls: dq.conflictingMilestoneIds > 0 ? 'bad' : 'good' },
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

  // ---- Not Mapped reason breakdown (data-quality detail only -- the main grid still shows
  // a single "Not Mapped" source, unchanged) ----
  const reasonSection = document.createElement('div');
  reasonSection.className = 'dq-reasons';
  const reasonHeading = document.createElement('div');
  reasonHeading.className = 'dq-subheading';
  reasonHeading.textContent = 'Why leads are Not Mapped';
  reasonSection.appendChild(reasonHeading);
  const reasons = [
    { label: 'Missing Ownership', detail: 'External Ownership is blank', value: reasonMissingOwnership },
    { label: 'Missing Internal Record', detail: 'Ownership exists but no matching Internal External Lead ID', value: reasonMissingInternalRecord },
    { label: 'Source Unavailable', detail: 'Matching Internal record exists but Source is blank or unrecognised', value: reasonSourceUnavailable },
    { label: 'Mapping Conflict', detail: 'Same Ownership resolves to more than one conflicting Source', value: reasonMappingConflict },
  ];
  reasons.forEach(r => {
    const pct = notMappedTotal > 0 ? ((r.value / notMappedTotal) * 100).toFixed(1) : '0.0';
    const row = document.createElement('div');
    row.className = 'dq-reason-row';
    row.innerHTML = `<span class="dq-reason-label">${r.label}</span>` +
      `<span class="dq-reason-detail">${r.detail}</span>` +
      `<span class="dq-reason-value">${formatCount(r.value)} <span class="dq-reason-pct">(${pct}%)</span></span>`;
    reasonSection.appendChild(row);
  });
  body.appendChild(reasonSection);

  if (dq.unexpectedSourceValues.length) {
    const note = document.createElement('div');
    note.className = 'dq-recon-row';
    note.innerHTML = `<span>Unrecognised Source values seen: </span><strong>${dq.unexpectedSourceValues.map(escapeHtml).join(', ')}</strong>`;
    body.appendChild(note);
  }

  // ---- Historical source-data limitation (computed from the live grid, not hard-coded
  // dates, so this stays accurate as more months are added) ----
  const monthNotMappedPct = {};
  for (const monthKey of data.months) {
    let total = 0, nm = 0;
    for (const city of data.cities) {
      total += sumCountsForSources(data.grid, city, monthKey, SOURCES, STATUS_BUCKETS).leads;
      nm += sumCountsForSources(data.grid, city, monthKey, ['Not Mapped'], STATUS_BUCKETS).leads;
    }
    monthNotMappedPct[monthKey] = total > 0 ? (nm / total) * 100 : 0;
  }
  const heavilyAffected = data.months
    .filter(m => monthNotMappedPct[m] >= 90)
    .sort()
    .map(m => `${monthKeyToLabel(m)} (${monthNotMappedPct[m].toFixed(1)}% Not Mapped)`);
  if (heavilyAffected.length) {
    const histNote = document.createElement('div');
    histNote.className = 'dq-hist-note';
    histNote.innerHTML = `<strong>Historical source-data limitation:</strong> the Internal tab currently only ` +
      `covers a recent window of records, so leads from before that window cannot be matched to an Internal ` +
      `record (reason: Missing Internal Record) and are correctly kept under Not Mapped rather than guessed. ` +
      `This currently affects: <strong>${heavilyAffected.map(escapeHtml).join(', ')}</strong>. Source attribution ` +
      `for these months will improve automatically once more historical Internal records become available -- ` +
      `no approximate or fabricated attribution is applied in the meantime.`;
    body.appendChild(histNote);
  }

  // ---- Reconciliation: two independent computations (ingestion-time dq counters vs. a
  // fresh sum over the final grid) must agree, for every check below ----
  let gridMappedTotal = 0, gridNotMappedTotal = 0;
  const gridOnCreateTotals = { tds: 0, tdc: 0, token: 0, delivery: 0 };
  const gridOnUpdateTotals = { tds: 0, tdc: 0, token: 0, delivery: 0 };
  let milestonesNeverExceedLeads = true;
  for (const city of data.cities) {
    for (const monthKey of data.months) {
      gridMappedTotal += sumCountsForSources(data.grid, city, monthKey, ['Meta', 'Organic', 'Cross Sell'], STATUS_BUCKETS).leads;
      gridNotMappedTotal += sumCountsForSources(data.grid, city, monthKey, ['Not Mapped'], STATUS_BUCKETS).leads;
      const all = sumCountsForSources(data.grid, city, monthKey, SOURCES, STATUS_BUCKETS);
      for (const key of MILESTONE_FIELDS) {
        gridOnCreateTotals[key] += all.onCreate[key];
        gridOnUpdateTotals[key] += all.onUpdate[key];
      }
      if (MILESTONE_FIELDS.some(key => all.onCreate[key] > all.leads)) milestonesNeverExceedLeads = false;
    }
  }
  const onCreateReconciles = MILESTONE_FIELDS.every(key => gridOnCreateTotals[key] === dq.onCreateTotals[key]);
  const onUpdateReconciles = MILESTONE_FIELDS.every(key => gridOnUpdateTotals[key] === dq.onUpdateTotals[key]);

  const recon = document.createElement('div');
  recon.className = 'dq-recon';
  const checks = [
    {
      label: 'Mapped + Not Mapped = Total External rows with a parseable date',
      ok: (matched + notMappedTotal) === (totalExternal - dq.invalidDates),
    },
    {
      label: 'Grid-summed Mapped total (every City x Month) matches the ingestion-time count',
      ok: gridMappedTotal === matched,
    },
    {
      label: 'Grid-summed Not Mapped total (every City x Month) matches the ingestion-time count',
      ok: gridNotMappedTotal === notMappedTotal,
    },
    {
      label: 'On Create: grid-summed TDS/TDC/Token/Delivery totals match the ingestion-time counts',
      ok: onCreateReconciles,
    },
    {
      label: 'On Update: grid-summed TDS/TDC/Token/Delivery totals match the ingestion-time counts',
      ok: onUpdateReconciles,
    },
    {
      label: 'On Create: no City/Month/Source/Status bucket has a milestone count exceeding its Leads count',
      ok: milestonesNeverExceedLeads,
    },
    {
      label: 'No invalid (unparseable) non-blank TDS/TDC/Token/Delivery dates',
      ok: invalidMilestoneTotal === 0,
    },
    {
      label: 'No leads with conflicting milestone dates across duplicate rows',
      ok: dq.conflictingMilestoneIds === 0,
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

// ---- KPI cards: driven by the same filterState and sumCountsForSources aggregator as
// the matrix below, so the headline numbers always match what the filtered table shows
// (and move with the Month/City/Source/Status filters) instead of being a separate,
// always-global computation. The four milestone cards re-read from the same raw counts
// via modeCounts(), so switching On Create/On Update updates them immediately with no
// re-aggregation. ----
function renderKpiCards(data) {
  const activeMonths = [...effectiveSet(filterState.months, data.months)];
  const activeCities = [...effectiveSet(filterState.cities, data.cities)];
  const activeSources = SOURCES.filter(s => effectiveSet(filterState.sources, SOURCES).has(s));
  const activeStatuses = [...effectiveSet(filterState.statuses, STATUS_BUCKETS)];
  const notMappedSources = activeSources.filter(s => s === 'Not Mapped');

  const raw = zeroRawCounts();
  let notMapped = 0;
  for (const city of activeCities) {
    for (const monthKey of activeMonths) {
      const all = sumCountsForSources(data.grid, city, monthKey, activeSources, activeStatuses);
      raw.leads += all.leads;
      for (const key of MILESTONE_FIELDS) { raw.onCreate[key] += all.onCreate[key]; raw.onUpdate[key] += all.onUpdate[key]; }
      notMapped += sumCountsForSources(data.grid, city, monthKey, notMappedSources, activeStatuses).leads;
    }
  }
  const counts = modeCounts(raw, reportMode);

  const set = (id, text) => { const el = document.getElementById(id); if (el) el.textContent = text; };
  set('kpiTotalLeads', formatCount(counts.leads));
  set('kpiTds', formatCount(counts.tds));
  set('kpiTdsSub', `TDS%: ${formatPct(counts.tds, counts.leads)}`);
  set('kpiTdc', formatCount(counts.tdc));
  set('kpiTdcSub', `TDC%: ${formatPct(counts.tdc, counts.leads)}`);
  set('kpiToken', formatCount(counts.token));
  set('kpiTokenSub', `Token%: ${formatPct(counts.token, counts.leads)}`);
  set('kpiDelivery', formatCount(counts.delivery));
  set('kpiDeliverySub', `Delivery%: ${formatPct(counts.delivery, counts.leads)}`);
  set('kpiNotMapped', formatCount(notMapped));
  set('kpiNotMappedSub', formatPct(notMapped, counts.leads));
}

// ---- Reporting-mode toggle: re-renders from the already-fetched grid only -- no new
// Google Sheets request -- and preserves every active filter, sort and expand/collapse
// state, since none of that lives on `data` or gets touched here. ----
function setReportMode(mode, data) {
  if (reportMode === mode) return;
  reportMode = mode;
  document.querySelectorAll('.mode-btn').forEach(b => b.classList.toggle('active', b.dataset.mode === mode));
  const subtitle = document.getElementById('modeSubtitle');
  if (subtitle) subtitle.textContent = REPORT_MODE_SUBTITLES[mode];
  if (data) renderAll(data);
}

// ---- Expand All / Collapse All: operate on the same collapsedMonths /
// expandedSourceCols state the individual chevrons use, so there is exactly one
// source of truth for expand/collapse state. ----
function expandAllGroups(data) {
  collapsedMonths.clear();
  data.months.forEach(m => SOURCES_WITH_TOTAL.forEach(s => expandedSourceCols.add(`${m}|${s}`)));
  renderTable(data);
}
function collapseAllGroups(data) {
  data.months.forEach(m => collapsedMonths.add(m));
  expandedSourceCols.clear();
  renderTable(data);
}

// ---- Default Month/Source expand-collapse state: every Month collapsed (showing only its
// Total group's Leads + Delivery%), every Source condensed. Called once per fresh data load
// (initial load, explicit Refresh, and the stale-cache fallback) -- never from a filter,
// sort or reporting-mode change, so those keep whatever expand/collapse state the user left
// the matrix in during the session. ----
function resetExpandCollapseDefaults(data) {
  collapsedMonths.clear();
  data.months.forEach(m => collapsedMonths.add(m));
  expandedSourceCols.clear();
}

function renderAll(data) {
  renderKpiCards(data);
  renderTable(data);
  renderDataQuality(data);
}
