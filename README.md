# Lead Performance Dashboard (Spinny)

An interactive, fully dynamic lead-performance dashboard that reads live from the
"Spinny Dashboard Backend" Google Sheet (`Internal` and `External` tabs), joins the two
tabs, classifies every lead, and renders a City × Month × Source performance matrix with
working filters and a built-in data-quality/reconciliation panel.

No build step, no backend server, no API keys. It is a static HTML/CSS/vanilla-JS site
that fetches the sheet's data directly from the browser at load time and on every
"Refresh data" click.

## Project structure

```
Spinny performance/
├── index.html          Page shell: topbar, filters, data-quality panel, matrix table
├── css/
│   └── styles.css      All styling (palette, layout, sticky header/column rules)
├── js/
│   ├── csvParser.js     RFC4180 CSV parser + header-to-column-index helper
│   ├── constants.js      Sheet ID/URLs, source map, status classification, metrics,
│   │                     date parsing, percentage/number formatting
│   ├── dataPipeline.js   Fetch both tabs, join Internal↔External, classify, build the
│   │                     single pre-aggregated {city}{month}{source} grid, data-quality
│   │                     counters
│   ├── render.js         Filters UI, the 3-row grouped-header matrix table, expand/
│   │                     collapse, data-quality panel rendering
│   └── app.js            Orchestration: refresh flow, status/error states, localStorage
│                          cache fallback, event wiring
├── serve.ps1            Convenience local static-file server (Windows/PowerShell)
└── README.md            This file
```

No other files or folders belong to this project; everything needed to run it lives here.

## Running it locally

Google Sheets' CSV export is fetched with `fetch()`, which browsers block on a bare
`file://` page (treated as a null/opaque origin). So the folder must be served over
HTTP — any static file server works. The simplest option, included here:

```powershell
powershell -ExecutionPolicy Bypass -File serve.ps1
```

Then open **http://localhost:8731/** in a browser. (Pass `-Port 8080` etc. to use a
different port.) Any other static server (e.g. `npx serve .`, VS Code's "Live Server")
works identically if Node/an editor extension is available — nothing in the code is
specific to `serve.ps1`.

## Data connection

The dashboard reads both tabs of the sheet
(`https://docs.google.com/spreadsheets/d/1NLr50tz7-AfZ_GS8s1j33zWsD8Ivf_PoyC4CRyO-7MM`)
through Google's public **gviz CSV export** endpoint:

```
https://docs.google.com/spreadsheets/d/{SHEET_ID}/gviz/tq?tqx=out:csv&sheet={TabName}
```

This requires **no API key and no credentials** — it works only because the sheet is
shared as "Anyone with the link can view." There is nothing to configure; dynamic,
credential-free access was verified end-to-end during development.

**If sharing is ever changed to private**, the gviz request will fail (non-200 /
HTML-login-page response instead of CSV). The dashboard detects this, shows a clear
error banner instead of crashing or silently showing stale/fake data, and — if a
previous successful load exists — falls back to the last cached data (read from
`localStorage`) with a visible "showing cached data from <time>, last refresh failed"
notice. To restore live access in that case, re-share the sheet as "Anyone with the
link — Viewer," or adapt `gvizCsvUrl()` in `js/constants.js` to an authenticated
endpoint if the sheet must stay private.

New rows, new cities, new months, and new source values in the sheet appear
automatically on the next refresh — nothing is hardcoded. Only the *set of valid status
strings and the source-mapping table* (below) are fixed in `constants.js`, by design,
because they encode business rules the spec requires, not raw data.

## Source-mapping logic

Each External row's `Ownership` value is joined against Internal's `External Lead ID`
(both trimmed and case-normalized; blank/`NaN`/`NA` treated as blank; no fuzzy matching).
The matched Internal row's `Source` is translated via:

| Internal `Source` (case-insensitive) | Dashboard bucket |
|---|---|
| Desktop | Organic |
| Mobile | Organic |
| Facebook | Meta |
| Internal | Cross Sell |
| NA / blank | Cross Sell |
| anything else | flagged as "unrecognised" in the data-quality panel, bucketed as Not Mapped |

A lead is bucketed as **Not Mapped** when: `Ownership` is blank, `Ownership` doesn't
match any Internal row, the matched Internal row's own Source value is blank/unrecognised,
or the same `Ownership` value matches Internal rows with **conflicting** Source values
(ambiguous — never guessed).

Verified against the live sheet: every Internal `Source` value found is one of
`Desktop / Mobile / Facebook / Internal / NA` — i.e. **0 unrecognised source values** in
the current data.

## Status classification

Each External row's `Current_Status` is classified into exactly one bucket:

- **Visit** — `Current_Status` is exactly `"Visit Completed"`
- **Lost Purchased** — `Current_Status` is one of the 11 exact strings specified (bought
  elsewhere/another car, for any of "Option not available / Pricing issues / Quality
  issues", old/new)
- **Retailed** — `Current_Status` is exactly `"Delivery done"`
- **Other / in progress** — everything else, **including blank** `Current_Status`
  (351 leads in the live data) — still counted in **Leads**, just not in the other three
  buckets, per spec

All three exact-match strings and all 11 "Lost Purchased" strings were independently
verified against the live sheet's actual distinct values before being hardcoded — none
were assumed.

## Reconciliation results (at last verification)

From the Data Quality & Reconciliation panel, cross-checked against an independent
offline analysis of the full sheet:

| Check | Value |
|---|---|
| Total External records | 44,892 |
| External records with non-blank Ownership | 19,062 |
| Successfully mapped leads (Meta/Organic/Cross Sell) | 2,734 |
| Not Mapped leads (blank or unmatched Ownership) | 42,158 |
| Duplicate Internal `External Lead ID`s | 0 |
| Ownership values matching >1 Internal row | 0 |
| Leads with blank `Current_Status` | 351 |
| Unrecognised Internal Source values | 0 |
| Leads with conflicting source mapping (same ID, multiple sources) | 0 |
| External rows with duplicate `id` | 0 |
| Rows with invalid/unparseable `Lead_date` (excluded from matrix) | 0 |
| Rows with blank city (bucketed as "Unknown") | 0 |

All four reconciliation checks (mapped+unmapped = total, all 11 Lost-Purchased strings
recognised, no duplicate Internal IDs, no duplicate External ids) show green. These
numbers are computed live by the dashboard on every refresh, never hardcoded.

## Assumptions made

- **City dimension only; State deferred** — the External tab has no State column, and
  its 31 city values (e.g. "NCR", "others") don't reliably map 1:1 onto Internal's
  17-city/13-state reference list. Rather than guess a city→state mapping, this was
  raised with the requester, who chose to ship City-only for this iteration. A City/State
  toggle can be added later once a verified city→state reference is supplied.
- **Lead_date (External) is the date basis** for the Month grouping, since External is
  the authoritative source of the leads being measured.
- Google's gviz CSV export renders this sheet's dates as `M/D/YYYY`; this was verified
  against known same-row dates during analysis (see the comment in
  `parseFlexibleDate()` in `js/constants.js`). ISO and `D-MMM-YY` formats are also
  handled as fallbacks.
- A blank `Current_Status` is counted in **Leads** but not in Visit/Lost
  Purchased/Retailed, per the spec's explicit instruction, rather than excluded entirely.

## Dynamic refresh — confirmed working

- Initial load and the **Refresh data** button both re-fetch both tabs live from Google
  Sheets, re-run the full join/classify/aggregate pipeline, and re-render — tested
  directly in-browser: clicking Refresh shows a "Refreshing…" status and loading overlay,
  then returns to "Live" with an updated "Last refreshed" timestamp on completion.
- Filter changes (Month/City/Source/Status, and Reset) recompute instantly from the
  pre-built in-memory aggregation grid — no re-fetch and no full re-scan of the ~45k raw
  rows — confirmed by testing each filter individually, including that the Status filter
  correctly narrows the Leads count itself, and that Contribution % and the Grand Total
  row recompute correctly under every filter combination tested.
- A failed refresh shows a visible error banner and, if a previous successful load
  exists, falls back to the cached copy rather than crashing or showing fabricated data.

## Remaining limitations

- **State view is deferred** (see Assumptions above) — rows are City-only in this
  iteration.
- Expand/collapse is implemented at the **Month group** and **Source group** header
  levels (collapsing a Source group condenses it to Leads / Lead-to-Retail% /
  Contribution%; collapsing a Month hides all of that month's columns). Per-metric
  column hide/show was not requested and is not implemented.
- The dashboard has been tested against the live sheet's current ~44.9k External /
  ~2.8k Internal rows. Very large future growth in row count has not been
  load-tested beyond this.
