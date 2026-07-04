// Loads processed data from /data. TopoJSON boundary files are converted to
// GeoJSON FeatureCollections here so deck.gl's GeoJsonLayer can consume them.
import { feature } from 'topojson-client'

const BASE = import.meta.env.BASE_URL || '/'

async function getJSON(path) {
  const res = await fetch(BASE + 'data/' + path)
  if (!res.ok) throw new Error(`Failed to load data/${path} (${res.status})`)
  return res.json()
}

function topoToGeo(topo, objectName) {
  const obj = topo.objects[objectName]
  if (!obj) throw new Error(`TopoJSON object "${objectName}" not found`)
  const fc = feature(topo, obj)
  // ensure each feature has a stable string id in properties for joins
  for (const f of fc.features) {
    if (f.id != null) f.properties = { ...f.properties, fips: String(f.id) }
  }
  return fc
}

// Loaded on demand when the user drills into a state.
const countyFlowCache = {}
export async function loadCountyFlows(fips) {
  if (countyFlowCache[fips]) return countyFlowCache[fips]
  const res = await fetch(BASE + 'data/flows_county/' + fips + '.json')
  if (!res.ok) return (countyFlowCache[fips] = [])
  const data = await res.json()
  return (countyFlowCache[fips] = data)
}

let demoCache = null
export async function loadDemographicFlows() {
  if (demoCache) return demoCache
  const res = await fetch(BASE + 'data/flows_demographic.json')
  if (!res.ok) return (demoCache = {})
  return (demoCache = await res.json())
}

export async function loadAll() {
  const [manifest, statesTopo, countiesTopo, statePop, countyPop, flows, events, immigration] =
    await Promise.all([
      getJSON('manifest.json'),
      getJSON('geo/states-10m.json'),
      getJSON('geo/counties-10m.json'),
      getJSON('pop/states.json'),
      getJSON('pop/counties.json'),
      getJSON('flows.json'),
      getJSON('events.json'),
      getJSON('immigration.json'),
    ])

  // Pre-sort each record's available years so popAt() can bracket without re-sorting.
  indexYears(statePop)
  indexYears(countyPop)

  return {
    manifest,
    geo: {
      states: topoToGeo(statesTopo, 'states'),
      counties: topoToGeo(countiesTopo, 'counties'),
    },
    pop: { states: statePop, counties: countyPop },
    flows,
    events,
    immigration,
  }
}

function indexYears(lookup) {
  for (const rec of Object.values(lookup)) {
    rec._years = Object.keys(rec.pop).map(Number).sort((a, b) => a - b)
  }
}
