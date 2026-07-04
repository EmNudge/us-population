# The Peopling of America — US Population Movements, 1790–2020

An interactive map that shows **US population density over time** and animates **people moving** as glowing particle flows, with a time scrubber and side panels explaining *why* each migration happened (Irish Famine, the Gold Rush, the Great Migration, the Dust Bowl, the Sun Belt shift, and more).

![county view](scripts/shot-2020-counties.png)

## Run it

```bash
npm install
npm run data     # build public/data/* from the raw sources (only needed once, or after editing data)
npm run dev      # open http://localhost:5173
```

`npm run build` + `npm run preview` produces a static, deployable site.

## What you're looking at

- **Choropleth** — population density (people/km², log-scaled) per **state** or **county**. Toggle the level in the bottom bar.
- **Particle flows** — each glowing stream is a migration flow; thickness ∝ number of people. Three kinds:
  - **Real** (green, 2005–2022) — *actual* state-to-state moves from **IRS** county-to-county migration data (households that changed the address on their tax return). The top ~45 interstate flows each year.
  - **Estimated** (cyan, pre-2005) — net-migration flows *derived from the census itself*: for each decade a state's actual population is compared to what it "should" have been at the national growth rate; the shortfall/surplus is treated as out-/in-migration and drawn between states. This is the "everyone is moving" layer for the historical period.
  - **Curated** (warm colors) — 20 famous, hand-researched migrations with narration.

### Drill into a state
**Click any state** to zoom in and see its **county-to-county** moves for the current year (real IRS data, 2005–2022): orange streams are moves *within* the state (e.g. Los Angeles → the Inland Empire), green streams cross the state border. Click empty space or "Back to US" to zoom out.

### Time granularity
The step size gets finer as you approach the present, because that's when the data does:
- **1790–1989:** decade steps (decennial census); flows are modeled.
- **1990–2004:** yearly population (Census PEP estimates); flows still modeled.
- **2005–2022:** yearly population **and real IRS migration flows** (national interstate + per-state county drill-down).
A badge in the bottom bar shows which regime you're in. The decennial census is the only *full* head-count and only happens every 10 years — annual figures are official *estimates* (PEP) and *administrative* flows (IRS), which is why yearly data only exists for recent decades.
- **Left panel** — active migration stories for the current year, with causes.
- **Right panel** — immigration by country of origin for the current decade.
- **Scrubber** — drag to any year 1790–2020, or press play (0.5×–4×).

## Data sources (downloaded into `data/raw/`)

| Data | Source | Coverage |
|---|---|---|
| State population | Wikipedia historical population tables (modern boundaries) | **1790–2020**, every decade |
| County population | [Andrew Van Leuven historical county populations](https://andrewvanleuven.com/files/data/historical_county_populations_v2.csv) (Census-derived) | **1900–2020**, every decade |
| **Annual** county/state population | Census **Population Estimates Program** (`co-est*` files; 1990s from the CO-99-10 fixed-width series) | **1990–2023**, every year |
| **Real** migration flows | **IRS SOI** county-to-county migration data | **2004–2022**, every year |
| State/county boundaries | [topojson/us-atlas](https://github.com/topojson/us-atlas) 1:10m | modern |
| Historical boundaries | [Newberry Atlas of Historical County Boundaries](https://publications.newberry.org/ahcb/) | 1783–2000 (available in `data/raw/`, not yet wired in) |
| Immigration by origin | DHS Yearbook of Immigration Statistics, Table 2 | 1820s–2010s |
| Migration events | Hand-compiled from Census/Pew/scholarly consensus | 20 events |

### Known limitations
- **County population starts at 1900.** No free, no-auth machine-readable county file covers 1790–1899 (the gold standard, IPUMS NHGIS, needs an account). Before 1900, use the **state** level. The Newberry historical *boundary* files (down to 1629) are downloaded in `data/raw/` and could be wired in to show counties/states with their period-correct borders.
- **Estimated flows are a model, not a record** — they capture net redistribution between states from census deltas, not literal individual journeys. Curated flows are grounded in the historical record but their people-counts are rough scholarly estimates.
- Immigration figures count legal arrivals/LPRs, so they undercount unauthorized migration (notably mid-century Mexican flows).

## Project layout

```
data/raw/            raw downloads (gitignored)
scripts/build_data.mjs   raw  ->  public/data/*  (joins, geometry, flow derivation)
public/data/         processed data the app fetches
src/
  App.jsx            state, the animation clock, flow activation
  components/
    MapView.jsx      deck.gl layers: choropleth + particles + routes
    Timeline.jsx     scrubber + controls
    NarrationPanel.jsx  left (events) + right (immigration)
    Legend.jsx
  lib/
    scales.js        density color ramp + population interpolation
    particles.js     the particle-flow engine
    data.js          loads + converts TopoJSON -> GeoJSON
```

## Extending it
- **Historical boundaries:** `data/raw/US_HistStateTerr_Gen01.geojson` and `US_HistCounties_Gen01.geojson` carry `START_DATE`/`END_DATE` per feature — filter by the rendered year and join counties by `FIPS`, states by `NAME`.
- **Pre-1900 counties:** download the NHGIS county time series and add it to `build_data.mjs`.
- **More stories:** add to `data/raw/migration_events.json` and re-run `npm run data`.
