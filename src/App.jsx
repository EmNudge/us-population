import { useEffect, useRef, useState, useCallback } from 'react'
import MapView from './components/MapView'
import Timeline from './components/Timeline'
import Legend from './components/Legend'
import { EventsPanel, ImmigrationPanel, FlowBoardPanel } from './components/NarrationPanel'
import { loadAll, loadCountyFlows, loadDemographicFlows } from './lib/data'
import { createPool, syncParticles } from './lib/particles'
import { makeTimeScale } from './lib/timescale'

const PLAY_SECONDS = 46 // seconds to traverse the whole (dilated) timeline at 1× speed
const COUNTY_INTRA_COLOR = [255, 170, 80]  // moves within the focused state
const COUNTY_INTER_COLOR = [120, 220, 150] // moves crossing the state border
const US_VIEW = { longitude: -96, latitude: 38.5, zoom: 3.4 }

export default function App() {
  const [data, setData] = useState(null)
  const [error, setError] = useState(null)

  const [playing, setPlaying] = useState(false)
  const [speed, setSpeed] = useState(1)
  const [level, setLevel] = useState('states')
  const [showDensity, setShowDensity] = useState(true)
  const [showFlows, setShowFlows] = useState(true)
  const [focus, setFocus] = useState(null) // { fips, name } when drilled into a state
  const [flyTo, setFlyTo] = useState(null)
  const [lens, setLens] = useState(null) // { dim, key } demographic filter on modern flows
  const [, setTick] = useState(0)

  // Live values kept in refs so the animation loop never goes stale.
  const yearRef = useRef(1790)
  const playingRef = useRef(playing); playingRef.current = playing
  const speedRef = useRef(speed); speedRef.current = speed
  const showFlowsRef = useRef(showFlows); showFlowsRef.current = showFlows

  // Persistent, keyed particle pool: streams that continue across years keep their
  // particles; new / departing flows fade in / out instead of popping.
  const poolRef = useRef(createPool())
  const particlesRef = useRef([])
  const activeFlowsRef = useRef([])
  // Flow-source resolution: national by default; county flows when focused; demographic
  // flows when a lens is active (falling back to national outside the modern era).
  const nationalFlowsRef = useRef([])
  const countyFlowsRef = useRef([])
  const demoLensRef = useRef(null) // { flows, from, to }
  const flowModeRef = useRef('national') // 'national' | 'county' | 'demo'

  const bounds = useRef({ min: 1790, max: 2020 })
  const tsRef = useRef(null) // non-linear time scale (time dilation)

  useEffect(() => {
    loadAll()
      .then(d => {
        setData(d)
        nationalFlowsRef.current = d.flows
        const years = d.manifest.years || []
        const min = d.manifest.minYear ?? (years.length ? years[0] : 1790)
        const max = d.manifest.maxYear ?? (years.length ? years[years.length - 1] : 2020)
        bounds.current = { min, max }
        tsRef.current = makeTimeScale(min, max)
        yearRef.current = min
      })
      .catch(err => { console.error(err); setError(err.message) })
  }, [])

  // Recompute which flows are active this frame. Particles are no longer rebuilt
  // here — syncParticles diffs the set against the persistent pool every frame.
  const refreshFlows = useCallback(() => {
    const y = yearRef.current
    let source = nationalFlowsRef.current
    if (flowModeRef.current === 'county') source = countyFlowsRef.current
    else if (flowModeRef.current === 'demo') {
      const L = demoLensRef.current
      source = (L && y >= L.from && y <= L.to) ? L.flows : nationalFlowsRef.current
    }
    activeFlowsRef.current = source.filter(f => y >= f.startYear && y <= f.endYear)
  }, [])

  // Animation loop.
  useEffect(() => {
    if (!data) return
    let raf, last = null
    const loop = (now) => {
      if (last == null) last = now
      const dt = Math.min((now - last) / 1000, 0.05)
      last = now
      if (playingRef.current) {
        // Advance at a constant pace along the DILATED axis: dyear/dt scales with
        // total/weight, so sparse eras race by and data-rich eras crawl.
        const ts = tsRef.current
        const w = ts ? ts.weightAt(yearRef.current) : 1
        const perSec = ts ? ts.total / (PLAY_SECONDS * w) : 7
        yearRef.current += dt * speedRef.current * perSec
        if (yearRef.current >= bounds.current.max) {
          yearRef.current = bounds.current.max
          setPlaying(false)
        }
      }
      refreshFlows()
      // Wall-clock dt drives the group fade; playback-scaled step drives motion.
      const phaseDt = dt * (playingRef.current ? Math.max(speedRef.current, 1) : 1)
      const flowsForPool = showFlowsRef.current ? activeFlowsRef.current : []
      particlesRef.current = syncParticles(poolRef.current, flowsForPool, dt, phaseDt)
      setTick(t => (t + 1) % 1e9)
      raf = requestAnimationFrame(loop)
    }
    raf = requestAnimationFrame(loop)
    return () => cancelAnimationFrame(raf)
  }, [data, refreshFlows])

  // Spacebar toggles play/pause globally (except when typing in a form field).
  useEffect(() => {
    if (!data) return
    const onKey = (e) => {
      if (e.code !== 'Space' && e.key !== ' ') return
      const t = e.target
      const tag = t?.tagName
      if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA' || t?.isContentEditable) return
      e.preventDefault()
      if (yearRef.current >= bounds.current.max) yearRef.current = bounds.current.min
      setPlaying(p => !p)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [data])

  const onScrub = useCallback((y) => {
    yearRef.current = y
    refreshFlows()
    setTick(t => t + 1)
  }, [refreshFlows])

  // Drill into a state's county-to-county flows (or exit when fips is null).
  const onPickRegion = useCallback(async (stateFips) => {
    if (!data) return
    if (!stateFips) {
      flowModeRef.current = 'national'
      setFocus(null)
      setFlyTo({ ...US_VIEW })
      setLevel('states')
      refreshFlows()
      return
    }
    if (focus && focus.fips === stateFips) return
    const st = data.pop.states[stateFips]
    const raw = await loadCountyFlows(stateFips)
    countyFlowsRef.current = raw.map((f, i) => ({
      id: `cty-${stateFips}-${i}`,
      kind: 'county',
      startYear: f.year, endYear: f.year + 1,
      source: f.source, target: f.target,
      people: f.people,
      color: f.intra ? COUNTY_INTRA_COLOR : COUNTY_INTER_COLOR,
      title: f.title,
    }))
    flowModeRef.current = 'county'
    setFocus({ fips: stateFips, name: st?.name || stateFips })
    setLevel('counties')
    if (st?.centroid) setFlyTo({ longitude: st.centroid[0], latitude: st.centroid[1], zoom: 5.6 })
    setLens(null) // drilling in supersedes the demographic lens
    refreshFlows()
  }, [data, focus, refreshFlows])

  // Filter modern flows to one demographic group (age/income bucket), or clear (null).
  const onLens = useCallback(async (sel) => {
    if (!data) return
    if (!sel) {
      setLens(null)
      demoLensRef.current = null
      flowModeRef.current = focus ? 'county' : 'national'
      refreshFlows()
      return
    }
    const demo = await loadDemographicFlows()
    const dimFlows = demo?.[sel.dim]?.flows || []
    const from = data.manifest.realFlowsFrom || 2005, to = (data.manifest.realFlowsTo || 2022) + 1
    demoLensRef.current = {
      from, to,
      flows: dimFlows
        .filter(f => f.bucket === sel.key)
        .map((f, i) => ({
          id: `demo-${sel.dim}-${sel.key}-${i}`, kind: 'demo',
          startYear: from, endYear: to,
          source: f.source, target: f.target, people: f.people, color: f.color, title: f.title,
        })),
    }
    flowModeRef.current = 'demo'
    if (focus) { setFocus(null); setFlyTo({ ...US_VIEW }); setLevel('states') } // lens is national
    setLens(sel)
    refreshFlows()
  }, [data, focus, refreshFlows])

  if (error) {
    return (
      <div className="loading">
        <div className="err">
          <b>Couldn't load the dataset.</b><br />{error}<br /><br />
          Run <code>npm run data</code> to generate <code>public/data/</code> from the downloaded sources, then reload.
        </div>
      </div>
    )
  }
  if (!data) {
    return <div className="loading"><div className="spin" /><div>Loading two centuries of census data…</div></div>
  }

  const year = yearRef.current
  const colorYear = Math.round(year)
  const geojson = data.geo[level]
  const popLookup = data.pop[level]

  const { realFlowsFrom, annualFrom } = data.manifest
  const granularity = realFlowsFrom && year >= realFlowsFrom
    ? { label: 'yearly · real IRS flows', real: true }
    : annualFrom && year >= annualFrom
      ? { label: 'yearly · modeled flows', real: false }
      : { label: 'decade · modeled flows', real: false }

  // The modern, data-rich era earns an extra "top moves" panel.
  const showBoard = showFlows && (granularity.real || !!focus)

  // Demographic composition of movers (ACS) shown on the board in the modern era.
  const demoMeta = data.manifest.demographic
  const compDim = lens?.dim || 'age'
  const demographicComp = (showBoard && !focus && demoMeta?.[compDim]) ? {
    label: `by ${compDim} · ACS 2016–20`,
    active: lens?.key || null,
    buckets: demoMeta[compDim].map(b => ({ key: b.key, people: b.total, color: `rgb(${b.color.join(',')})` })),
  } : null

  return (
    <div className="app">
      <MapView
        geojson={geojson}
        popLookup={popLookup}
        colorYear={colorYear}
        level={level}
        events={data.events}
        particles={particlesRef.current}
        flows={showFlows ? activeFlowsRef.current : []}
        showDensity={showDensity}
        showFlows={showFlows}
        frame={performance.now() | 0}
        onPickRegion={onPickRegion}
        focusFips={focus?.fips}
        flyTo={flyTo}
      />

      <div className="header">
        <h1>The Peopling of America</h1>
        <div className="sub">
          {focus
            ? <>Drill-down · click empty space or “Back” to zoom out</>
            : <>Population density & migration flows, 1790–2023 · <b>click a state</b> to see its county-to-county moves</>}
        </div>
      </div>

      {focus && (
        <div className="focus-banner">
          <button className="back-btn" onClick={() => onPickRegion(null)}>← Back to US</button>
          <div className="fb-text">
            <div className="fb-title">{focus.name} · county-to-county moves</div>
            <div className="fb-sub">
              {year >= (realFlowsFrom || 9999) && year <= (data.manifest.realFlowsTo || 0)
                ? <><span className="k orange" /> within-state &nbsp; <span className="k green" /> across the border · IRS {Math.round(year)}</>
                : <>real flow data only {realFlowsFrom}–{data.manifest.realFlowsTo} — scrub into that range</>}
            </div>
          </div>
        </div>
      )}

      <EventsPanel events={data.events} year={year} compact={showBoard} />
      <ImmigrationPanel immigration={data.immigration} year={year} states={data.pop.states} annualFrom={data.manifest.annualFrom} />
      {showBoard && (
        <FlowBoardPanel
          flows={activeFlowsRef.current.filter(f => f.kind === 'real' || f.kind === 'county' || f.kind === 'demo')}
          year={year} focused={!!focus} demographic={demographicComp}
        />
      )}
      <Legend level={level} />

      {granularity.real && !focus && demoMeta && (
        <div className="movers-control">
          <span className="movers-label">Movers</span>
          <select
            className="lens-select"
            value={lens ? `${lens.dim}:${lens.key}` : ''}
            onChange={e => {
              const v = e.target.value
              if (!v) return onLens(null)
              const [dim, key] = v.split(':')
              onLens({ dim, key })
            }}
          >
            <option value="">Everyone</option>
            {Object.entries(demoMeta).map(([dim, buckets]) => (
              <optgroup key={dim} label={dim === 'age' ? 'By age' : 'By income'}>
                {buckets.map(b => <option key={b.key} value={`${dim}:${b.key}`}>{b.key}</option>)}
              </optgroup>
            ))}
          </select>
        </div>
      )}

      <Timeline
        minYear={bounds.current.min}
        maxYear={bounds.current.max}
        timescale={tsRef.current}
        year={year}
        playing={playing}
        speed={speed}
        level={level}
        showDensity={showDensity}
        showFlows={showFlows}
        granularity={granularity}
        onScrub={onScrub}
        onTogglePlay={() => {
          if (yearRef.current >= bounds.current.max) yearRef.current = bounds.current.min
          setPlaying(p => !p)
        }}
        onSpeed={setSpeed}
        onLevel={setLevel}
        onToggleDensity={() => setShowDensity(s => !s)}
        onToggleFlows={() => setShowFlows(s => !s)}
      />
    </div>
  )
}
