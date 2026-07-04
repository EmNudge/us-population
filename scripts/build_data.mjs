// Turns data/raw/* into public/data/* consumed by the app.
//   node scripts/build_data.mjs
import { readFileSync, writeFileSync, mkdirSync, copyFileSync, readdirSync, existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { feature } from 'topojson-client'
import { geoArea, geoCentroid } from 'd3-geo'

const __dirname = dirname(fileURLToPath(import.meta.url))
const ROOT = join(__dirname, '..')
const RAW = join(ROOT, 'data', 'raw')
const OUT = join(ROOT, 'public', 'data')
mkdirSync(join(OUT, 'geo'), { recursive: true })
mkdirSync(join(OUT, 'pop'), { recursive: true })

const EARTH_R = 6371.0088 // km
const DECADES = []
for (let y = 1790; y <= 2020; y += 10) DECADES.push(y)

const readJSON = f => JSON.parse(readFileSync(join(RAW, f), 'utf8'))

// --- minimal CSV parser (handles quoted fields with commas) ---
function parseCSV(text) {
  const rows = []
  let row = [], field = '', inQ = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (inQ) {
      if (c === '"') { if (text[i + 1] === '"') { field += '"'; i++ } else inQ = false }
      else field += c
    } else if (c === '"') inQ = true
    else if (c === ',') { row.push(field); field = '' }
    else if (c === '\n') { row.push(field); rows.push(row); row = []; field = '' }
    else if (c === '\r') { /* skip */ }
    else field += c
  }
  if (field.length || row.length) { row.push(field); rows.push(row) }
  return rows
}

// --- geometry: centroid [lng,lat] and area km² per feature ---
function geoStats(fc) {
  const byFips = {}
  for (const f of fc.features) {
    const fips = String(f.id)
    byFips[fips] = {
      name: f.properties?.name || fips,
      centroid: geoCentroid(f).map(v => +v.toFixed(4)),
      areaKm2: +(geoArea(f) * EARTH_R * EARTH_R).toFixed(2),
    }
  }
  return byFips
}

console.log('Reading boundaries…')
const statesTopo = readJSON('states-10m.json')
const countiesTopo = readJSON('counties-10m.json')
const stateFC = feature(statesTopo, statesTopo.objects.states)
const countyFC = feature(countiesTopo, countiesTopo.objects.counties)
const stateGeo = geoStats(stateFC)
const countyGeo = geoStats(countyFC)
const nameToFips = {}
for (const [fips, g] of Object.entries(stateGeo)) nameToFips[g.name] = fips

// --- STATE population (long: state,year,population) joined by name ---
console.log('Building state population…')
const stateRows = parseCSV(readFileSync(join(RAW, 'state_population_1790_2020.csv'), 'utf8'))
const sHead = stateRows[0]
const si = { state: sHead.indexOf('state'), year: sHead.indexOf('year'), pop: sHead.indexOf('population') }
const statePop = {}
for (let r = 1; r < stateRows.length; r++) {
  const row = stateRows[r]; if (!row[si.state]) continue
  const fips = nameToFips[row[si.state]]
  if (!fips) continue
  const yr = +row[si.year], val = row[si.pop] === '' ? null : +row[si.pop]
  if (val == null || Number.isNaN(val)) continue
  if (!statePop[fips]) statePop[fips] = { ...stateGeo[fips], pop: {} }
  statePop[fips].pop[yr] = val
}

// --- COUNTY population (wide: cty_fips,cty,pop_2020..pop_1900) ---
console.log('Building county population…')
const countyRows = parseCSV(readFileSync(join(RAW, 'county_population_vanleuven_1900_2020.csv'), 'utf8'))
const cHead = countyRows[0]
const yearCols = cHead.map((h, i) => ({ i, y: /^pop_(\d{4})$/.test(h) ? +h.slice(4) : null })).filter(c => c.y)
const fipsCol = cHead.indexOf('cty_fips')
const countyPop = {}
for (let r = 1; r < countyRows.length; r++) {
  const row = countyRows[r]
  let fips = row[fipsCol]; if (!fips) continue
  fips = fips.padStart(5, '0')
  const geo = countyGeo[fips]; if (!geo) continue
  const rec = { ...geo, pop: {} }
  for (const { i, y } of yearCols) {
    const v = row[i]; if (v && v !== 'NA' && !Number.isNaN(+v)) rec.pop[y] = +v
  }
  countyPop[fips] = rec
}

// --- ANNUAL county population from Census PEP (merged onto the decade series) ---
// Generic: any co-est*.csv with POPESTIMATE{year} columns + STATE/COUNTY fips.
console.log('Merging annual PEP estimates…')
let annualYears = new Set()
try {
  const pepDir = join(RAW, 'pep')
  const pepFiles = readdirSync(pepDir).filter(f => /\.csv$/i.test(f))
  for (const file of pepFiles) {
    const rows = parseCSV(readFileSync(join(pepDir, file), 'latin1'))
    if (rows.length < 2) continue
    const head = rows[0]
    const popCols = head.map((h, i) => ({ i, y: /^POPESTIMATE(\d{4})$/i.exec(h)?.[1] })).filter(c => c.y)
    if (!popCols.length) { console.log(`  (skip ${file}: no POPESTIMATE cols)`); continue }
    const iState = head.indexOf('STATE'), iCounty = head.indexOf('COUNTY'), iSum = head.indexOf('SUMLEV')
    if (iState < 0 || iCounty < 0) { console.log(`  (skip ${file}: no STATE/COUNTY)`); continue }
    let merged = 0
    for (let r = 1; r < rows.length; r++) {
      const row = rows[r]; if (!row[iState]) continue
      if (iSum >= 0 && +row[iSum] !== 50) continue            // county rows only (SUMLEV 50)
      const cf = String(row[iCounty]).padStart(3, '0')
      if (cf === '000') continue                               // state summary row
      const fips = String(row[iState]).padStart(2, '0') + cf
      const rec = countyPop[fips]; if (!rec) continue
      for (const { i, y } of popCols) {
        const v = +row[i]
        if (v > 0) { rec.pop[+y] = v; annualYears.add(+y) }
      }
      merged++
    }
    console.log(`  ${file}: ${popCols.map(c => c.y).join(',')} (${merged} counties)`)
  }
  // Roll county annual estimates up to annual state totals, merged onto state series.
  if (annualYears.size) {
    const yrs = [...annualYears]
    const acc = {} // stateFips -> { year: sum }
    for (const [fips, rec] of Object.entries(countyPop)) {
      const sf = fips.slice(0, 2)
      const a = acc[sf] || (acc[sf] = {})
      for (const y of yrs) if (rec.pop[y] != null) a[y] = (a[y] || 0) + rec.pop[y]
    }
    for (const [sf, a] of Object.entries(acc)) {
      const s = statePop[sf] || (statePop[sf] = { ...(stateGeo[sf] || {}), pop: {} })
      for (const y of yrs) if (a[y] != null) s.pop[y] = a[y]
    }
  }
} catch (e) {
  console.warn('  PEP merge skipped:', e.message)
}

// --- events + immigration ---
console.log('Building events & immigration…')
const rawEvents = readJSON('migration_events.json')
const EVENT_COLORS = [
  [255, 196, 84], [255, 122, 92], [120, 200, 255], [180, 130, 255],
  [255, 150, 200], [130, 230, 160], [255, 170, 60], [90, 200, 220],
  [230, 110, 130], [160, 210, 120],
]
const events = rawEvents.map((e, i) => ({
  ...e,
  color: EVENT_COLORS[i % EVENT_COLORS.length],
}))

const rawImmig = readJSON('immigration_by_origin.json')
const immigration = rawImmig
  .map(r => ({
    // Source uses fiscal decades ("1851-1860"); bucket to the census decade (1850s).
    decade: Math.round(parseInt(String(r.decade).slice(0, 4), 10) / 10) * 10,
    origin_country_or_region: r.origin_country_or_region,
    approx_number: r.approx_number,
    notes: r.notes,
  }))
  // drop the "Total (all origins)" rows from the bar list; keep country rows
  .filter(r => !/total/i.test(r.origin_country_or_region || ''))

// --- FLOWS ---
console.log('Deriving migration flows…')
const flows = []

// (a) curated, named flows from historical events (originLatLng is [lat,lng])
events.forEach(e => {
  if (!e.originLatLng || !e.destinationLatLng) return
  flows.push({
    id: 'evt-' + e.id,
    kind: 'curated',
    eventId: e.id,
    title: e.title,
    startYear: e.startYear,
    endYear: e.endYear,
    source: [e.originLatLng[1], e.originLatLng[0]],
    target: [e.destinationLatLng[1], e.destinationLatLng[0]],
    people: e.approxPeople || 100000,
    color: e.color,
  })
})

// (b) REAL state-to-state flows + per-state county drill-down from IRS SOI data.
// Origin state / dest state are at cols 0 / 2 in every schema; persons (n2) at col 7 for
// the raw IRS files, col 5 for our normalized pre-2005 files. County→county rows are
// aggregated to interstate state pairs (national) and bucketed per state (drill-down).
const REAL_COLOR = [120, 220, 150]
const REAL_TOP_N = 45
const COUNTY_TOP_N = 60
let realFlowYears = []
const perStateCounty = {}
const pad2 = n => String(n).padStart(2, '0'), pad3 = n => String(n).padStart(3, '0')
function ingestOutflow(lines, year, n2Idx) {
  const pairs = new Map(), buckets = {}
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i]; if (!line) continue
    const c = line.replace(/"/g, '').split(',')
    const os = parseInt(c[0], 10), ds = parseInt(c[2], 10), n2 = parseInt(c[n2Idx], 10)
    if (!(os >= 1 && os <= 56) || !(ds >= 1 && ds <= 56)) continue
    if (!(n2 > 0)) continue
    const oc = pad2(os) + pad3(parseInt(c[1], 10)), dc = pad2(ds) + pad3(parseInt(c[3], 10))
    if (oc === dc) continue
    const rec = { oc, dc, people: n2, intra: os === ds }
    ;(buckets[os] || (buckets[os] = [])).push(rec)
    if (ds !== os) {
      ;(buckets[ds] || (buckets[ds] = [])).push(rec)
      const key = os + '>' + ds
      pairs.set(key, (pairs.get(key) || 0) + n2)
    }
  }
  const ranked = [...pairs.entries()]
    .map(([k, people]) => { const [o, d] = k.split('>'); return { o, d, people } })
    .sort((a, b) => b.people - a.people).slice(0, REAL_TOP_N)
  let added = 0
  for (const r of ranked) {
    const og = stateGeo[pad2(r.o)], dg = stateGeo[pad2(r.d)]
    if (!og || !dg) continue
    flows.push({
      id: `real-${year}-${pad2(r.o)}-${pad2(r.d)}`, kind: 'real',
      startYear: year, endYear: year + 1, source: og.centroid, target: dg.centroid,
      people: r.people, color: REAL_COLOR, title: `${og.name} → ${dg.name}`,
    })
    added++
  }
  if (added) realFlowYears.push(year)
  for (const [sf, arr] of Object.entries(buckets)) {
    arr.sort((a, b) => b.people - a.people)
    const list = perStateCounty[pad2(sf)] || (perStateCounty[pad2(sf)] = [])
    for (const f of arr.slice(0, COUNTY_TOP_N)) {
      const og = countyGeo[f.oc], dg = countyGeo[f.dc]
      if (!og || !dg) continue
      list.push({ year, source: og.centroid, target: dg.centroid, people: f.people, intra: f.intra, title: `${og.name} → ${dg.name}` })
    }
  }
}
try {
  const irsDir = join(RAW, 'irs_migration')
  for (const file of readdirSync(irsDir).filter(f => /^countyoutflow\d{4}\.csv$/.test(f)).sort()) {
    const tok = file.match(/(\d{4})/)[1]
    ingestOutflow(readFileSync(join(irsDir, file), 'utf8').split('\n'), 2000 + parseInt(tok.slice(2), 10), 7)
  }
  const preDir = join(RAW, 'irs_pre2005') // normalized 1990s–2004 outflow files (n2 at col 5)
  if (existsSync(preDir)) {
    for (const file of readdirSync(preDir).filter(f => /^outflow_\d{4}\.csv$/.test(f)).sort()) {
      ingestOutflow(readFileSync(join(preDir, file), 'utf8').split('\n'), parseInt(file.match(/(\d{4})/)[1], 10), 5)
    }
  }
  realFlowYears = [...new Set(realFlowYears)].sort()
  if (realFlowYears.length) console.log(`  real flows: ${realFlowYears.length} yrs (${realFlowYears[0]}–${realFlowYears[realFlowYears.length - 1]}); drill-down ${Object.keys(perStateCounty).length} states`)
} catch (e) {
  console.warn('  IRS real flows skipped:', e.message)
}

// (c) estimated net-migration flows per decade — shown only BEFORE real flows begin.
// surplus = actual pop[d+10] - expected (pop[d] * national growth factor).
const EST_COLOR = [95, 175, 225]
const REAL_FLOWS_FROM = realFlowYears.length ? realFlowYears[0] : 2005
for (let di = 0; di < DECADES.length - 1; di++) {
  const d = DECADES[di], d2 = DECADES[di + 1]
  if (d >= REAL_FLOWS_FROM) continue     // decades starting after real flows begin
  const endY = Math.min(d2, REAL_FLOWS_FROM) // clip so real flows take over seamlessly
  const present = Object.entries(statePop).filter(([, s]) => s.pop[d] > 0 && s.pop[d2] > 0)
  const sum0 = present.reduce((a, [, s]) => a + s.pop[d], 0)
  const sum1 = present.reduce((a, [, s]) => a + s.pop[d2], 0)
  if (!sum0) continue
  const g = sum1 / sum0
  const surplus = present.map(([fips, s]) => ({
    fips, name: s.name, centroid: s.centroid,
    s: s.pop[d2] - s.pop[d] * g,
  }))
  const sources = surplus.filter(x => x.s < 0).sort((a, b) => a.s - b.s).slice(0, 7)
  const sinks = surplus.filter(x => x.s > 0).sort((a, b) => b.s - a.s).slice(0, 6)
  const totalIn = sinks.reduce((a, x) => a + x.s, 0) || 1
  const decadeFlows = []
  for (const src of sources) {
    const out = -src.s
    for (const dst of sinks.slice(0, 3)) {
      const share = dst.s / totalIn
      const people = out * share
      if (people < 15000) continue
      decadeFlows.push({
        id: `est-${d}-${src.fips}-${dst.fips}`,
        kind: 'estimated',
        startYear: d, endYear: endY,
        source: src.centroid, target: dst.centroid,
        people: Math.round(people),
        color: EST_COLOR,
        title: `${src.name} → ${dst.name}`,
      })
    }
  }
  // keep the dozen biggest estimated flows per decade
  decadeFlows.sort((a, b) => b.people - a.people)
  flows.push(...decadeFlows.slice(0, 12))
}

// (d) ACS demographic flows: state-to-state moves broken down by age / income bucket.
const DEMO_PALETTE = [
  [120, 200, 255], [90, 220, 200], [120, 220, 150], [255, 196, 84], [255, 130, 150], [180, 130, 255],
]
// Preferred bucket ordering (age then income); anything else keeps first-seen order.
const BUCKET_ORDER = ['under 18', '18-24', '25-44', '45-64', '65+', '<$25k', '$25-50k', '$50-75k', '$75k+']
function buildDemographicDimension(raw) {
  // distinct buckets in a sensible order
  const seen = []
  for (const r of raw) if (!seen.includes(r.bucket)) seen.push(r.bucket)
  const order = seen.slice().sort((a, b) => {
    const ia = BUCKET_ORDER.indexOf(a), ib = BUCKET_ORDER.indexOf(b)
    if (ia >= 0 && ib >= 0) return ia - ib
    return seen.indexOf(a) - seen.indexOf(b)
  })
  const colorOf = {}
  order.forEach((k, i) => { colorOf[k] = DEMO_PALETTE[i % DEMO_PALETTE.length] })
  const totals = Object.fromEntries(order.map(k => [k, 0]))
  const flows = []
  const byBucket = {}
  for (const r of raw) {
    if (r.o === r.d) continue                 // interstate only
    totals[r.bucket] += r.people
    ;(byBucket[r.bucket] || (byBucket[r.bucket] = [])).push(r)
  }
  for (const [bucket, arr] of Object.entries(byBucket)) {
    arr.sort((a, b) => b.people - a.people)
    for (const r of arr.slice(0, 40)) {
      const og = stateGeo[r.o], dg = stateGeo[r.d]
      if (!og || !dg) continue
      flows.push({
        id: `demo-${bucket}-${r.o}-${r.d}`, bucket,
        source: og.centroid, target: dg.centroid,
        people: r.people, color: colorOf[bucket],
        title: `${og.name} → ${dg.name}`,
      })
    }
  }
  return { buckets: order.map(k => ({ key: k, color: colorOf[k], total: totals[k] })), flows }
}
let demographic = null
try {
  const acsDir = join(RAW, 'acs')
  const dims = {}
  if (existsSync(join(acsDir, 'state_flows_age.json'))) dims.age = buildDemographicDimension(readJSON('acs/state_flows_age.json'))
  if (existsSync(join(acsDir, 'state_flows_income.json'))) dims.income = buildDemographicDimension(readJSON('acs/state_flows_income.json'))
  if (Object.keys(dims).length) {
    demographic = dims
    console.log(`  demographic flows: ${Object.entries(dims).map(([k, v]) => `${k}(${v.buckets.length})`).join(', ')}`)
  }
} catch (e) {
  console.warn('  ACS demographic skipped:', e.message)
}

// --- write everything ---
console.log('Writing output…')
if (demographic) writeFileSync(join(OUT, 'flows_demographic.json'), JSON.stringify(demographic))
copyFileSync(join(RAW, 'states-10m.json'), join(OUT, 'geo', 'states-10m.json'))
copyFileSync(join(RAW, 'counties-10m.json'), join(OUT, 'geo', 'counties-10m.json'))
writeFileSync(join(OUT, 'pop', 'states.json'), JSON.stringify(statePop))
writeFileSync(join(OUT, 'pop', 'counties.json'), JSON.stringify(countyPop))
writeFileSync(join(OUT, 'events.json'), JSON.stringify(events))
writeFileSync(join(OUT, 'immigration.json'), JSON.stringify(immigration))
writeFileSync(join(OUT, 'flows.json'), JSON.stringify(flows))
mkdirSync(join(OUT, 'flows_county'), { recursive: true })
for (const [sf, list] of Object.entries(perStateCounty)) {
  writeFileSync(join(OUT, 'flows_county', sf + '.json'), JSON.stringify(list))
}
// Overall bounds + granularity markers for the app.
const allPopYears = new Set()
for (const rec of Object.values(statePop)) Object.keys(rec.pop).forEach(y => allPopYears.add(+y))
for (const rec of Object.values(countyPop)) Object.keys(rec.pop).forEach(y => allPopYears.add(+y))
const maxYear = Math.max(2020, ...allPopYears)
writeFileSync(join(OUT, 'manifest.json'), JSON.stringify({
  years: DECADES,
  minYear: 1790,
  maxYear,
  annualFrom: annualYears.size ? Math.min(...annualYears) : null, // yearly pop resolution begins here
  realFlowsFrom: realFlowYears.length ? realFlowYears[0] : null,
  realFlowsTo: realFlowYears.length ? realFlowYears[realFlowYears.length - 1] : null,
  countyFlowStates: Object.keys(perStateCounty).sort(), // states with click-to-drill county flows
  demographic: demographic
    ? Object.fromEntries(Object.entries(demographic).map(([k, v]) => [k, v.buckets]))
    : null, // {age:[{key,color,total}], income:[...]} — flows live in flows_demographic.json
  levels: ['states', 'counties'],
  counts: {
    states: Object.keys(statePop).length,
    counties: Object.keys(countyPop).length,
    events: events.length,
    flows: flows.length,
    curatedFlows: flows.filter(f => f.kind === 'curated').length,
    estimatedFlows: flows.filter(f => f.kind === 'estimated').length,
    realFlows: flows.filter(f => f.kind === 'real').length,
    realFlowYears: realFlowYears.length,
  },
  notes: 'State pop full 1790–2020 (decade). County pop 1900+ (decade) then yearly PEP estimates. Real IRS state-to-state flows 2005–2022; earlier flows are modeled from census deltas.',
}))

const m = JSON.parse(readFileSync(join(OUT, 'manifest.json')))
console.log('Done:', JSON.stringify(m.counts, null, 0))
