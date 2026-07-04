import { useMemo, useState, useCallback, useEffect, useRef } from 'react'
import DeckGL from '@deck.gl/react'
import { FlyToInterpolator } from '@deck.gl/core'
import { GeoJsonLayer, ScatterplotLayer, PathLayer, TextLayer } from '@deck.gl/layers'
import { CollisionFilterExtension } from '@deck.gl/extensions'
import { densityColor, popAt, fmtNum } from '../lib/scales'
import { particleAlpha } from '../lib/particles'

const INITIAL_VIEW_STATE = {
  longitude: -96,
  latitude: 38.5,
  zoom: 3.4,
  minZoom: 2.5,
  maxZoom: 9,
  pitch: 0,
  bearing: 0,
}

// Sample a bowed quadratic bezier into a polyline for the static route lines.
function arcPath(src, tgt, ctrl, steps = 40) {
  const pts = []
  for (let i = 0; i <= steps; i++) {
    const t = i / steps
    const mt = 1 - t
    pts.push([
      mt * mt * src[0] + 2 * mt * t * ctrl[0] + t * t * tgt[0],
      mt * mt * src[1] + 2 * mt * t * ctrl[1] + t * t * tgt[1],
    ])
  }
  return pts
}

function controlPoint(src, tgt) {
  const mx = (src[0] + tgt[0]) / 2
  const my = (src[1] + tgt[1]) / 2
  const dx = tgt[0] - src[0], dy = tgt[1] - src[1]
  const len = Math.hypot(dx, dy) || 1
  const bow = Math.min(len * 0.22, 6)
  return [mx + (-dy / len) * bow, my + (dx / len) * bow]
}

export default function MapView({
  geojson, popLookup, colorYear, level, events,
  particles, flows, showDensity, showFlows, frame,
  onPickRegion, focusFips, flyTo,
}) {
  const [hover, setHover] = useState(null)
  const [flowHover, setFlowHover] = useState(null)
  const [viewState, setViewState] = useState(INITIAL_VIEW_STATE)
  const pickRef = useRef(onPickRegion)
  pickRef.current = onPickRegion

  // Animate the camera when the focus target changes.
  useEffect(() => {
    if (!flyTo) return
    setViewState(vs => ({
      ...vs, longitude: flyTo.longitude, latitude: flyTo.latitude, zoom: flyTo.zoom,
      transitionDuration: 1300, transitionInterpolator: new FlyToInterpolator(),
    }))
  }, [flyTo])

  // Choropleth: recomputed only when the integer year, level, or toggle changes.
  const choropleth = useMemo(() => {
    if (!showDensity || !geojson) return null
    const isFocus = f => focusFips && f.properties.fips.startsWith(focusFips)
    return new GeoJsonLayer({
      id: `density-${level}`,
      data: geojson,
      stroked: true,
      filled: true,
      getLineColor: f => isFocus(f) ? [255, 255, 255, 170] : [255, 255, 255, 18],
      lineWidthUnits: 'pixels',
      getLineWidth: f => isFocus(f) ? (level === 'states' ? 2 : 1) : (level === 'states' ? 0.8 : 0.3),
      getFillColor: f => {
        const rec = popLookup[f.properties.fips]
        if (!rec || !rec.areaKm2) return [10, 16, 24, 130]
        const pop = popAt(rec.pop, colorYear, rec._years)
        return densityColor(pop / rec.areaKm2)
      },
      updateTriggers: {
        getFillColor: [colorYear, level],
        getLineColor: focusFips,
        getLineWidth: focusFips,
      },
      pickable: true,
      autoHighlight: true,
      highlightColor: [255, 255, 255, 60],
      onHover: info => setHover(info && info.object ? info : null),
      onClick: info => {
        if (info?.object?.properties?.fips) {
          pickRef.current?.(info.object.properties.fips.slice(0, 2))
          return true // consume so the map-background handler doesn't also fire
        }
      },
      transitions: { getFillColor: 380 },
    })
  }, [geojson, popLookup, colorYear, level, showDensity, focusFips])

  // Static faint routes for the currently active flows (plus a wide transparent
  // companion path that is easy to hover — it reveals what each flow represents).
  const routeLayers = useMemo(() => {
    if (!showFlows || !flows || !flows.length) return []
    const data = flows.map(f => ({
      path: arcPath(f.source, f.target, controlPoint(f.source, f.target)),
      color: f.color,
      title: f.title,
      people: f.people,
    }))
    const visible = new PathLayer({
      id: 'routes',
      data,
      getPath: d => d.path,
      getColor: d => [...d.color, 42],
      getWidth: 1.4,
      widthUnits: 'pixels',
      capRounded: true,
      jointRounded: true,
    })
    const hitArea = new PathLayer({
      id: 'routes-hover',
      data,
      getPath: d => d.path,
      getColor: [0, 0, 0, 0],
      getWidth: 9,
      widthUnits: 'pixels',
      capRounded: true,
      jointRounded: true,
      pickable: true,
      onHover: info => setFlowHover(
        info && info.object
          ? { x: info.x, y: info.y, title: info.object.title, people: info.object.people, color: info.object.color }
          : null
      ),
    })
    return [visible, hitArea]
  }, [flows, showFlows])

  // Animated particles (rebuilt every frame — cheap, capped count).
  const glowLayer = showFlows && particles ? new ScatterplotLayer({
    id: 'particles-glow',
    data: particles,
    getPosition: d => d.pos,
    getRadius: 3.2,
    radiusUnits: 'pixels',
    getFillColor: d => [d.color[0], d.color[1], d.color[2], 60 * particleAlpha(d.phase) * (d.galpha ?? 1)],
    updateTriggers: { getPosition: frame, getFillColor: frame },
  }) : null

  const particleLayer = showFlows && particles ? new ScatterplotLayer({
    id: 'particles',
    data: particles,
    getPosition: d => d.pos,
    getRadius: 1.25,
    radiusUnits: 'pixels',
    getFillColor: d => {
      const a = particleAlpha(d.phase) * (d.galpha ?? 1)
      return [
        Math.min(d.color[0] + 60, 255),
        Math.min(d.color[1] + 60, 255),
        Math.min(d.color[2] + 60, 255),
        235 * a,
      ]
    },
    updateTriggers: { getPosition: frame, getFillColor: frame },
  }) : null

  // Pin the currently-active historical events to the map at their destination
  // (with a faint origin dot), capped to the largest few to avoid clutter.
  const eventLayers = useMemo(() => {
    if (!events || !events.length) return []
    const active = events
      .filter(e => e.startYear <= colorYear && colorYear <= e.endYear && e.destinationLatLng)
      .sort((a, b) => (b.approxPeople || 0) - (a.approxPeople || 0))
      .slice(0, 4)
    if (!active.length) return []
    const dest = active.map(e => ({
      pos: [e.destinationLatLng[1], e.destinationLatLng[0]],
      title: e.title,
      color: e.color || [255, 255, 255],
      approxPeople: e.approxPeople || 0,
    }))
    const origin = active
      .filter(e => e.originLatLng)
      .map(e => ({ pos: [e.originLatLng[1], e.originLatLng[0]], color: e.color || [255, 255, 255] }))
    return [
      new ScatterplotLayer({
        id: 'event-origins',
        data: origin,
        getPosition: d => d.pos,
        getRadius: 3,
        radiusUnits: 'pixels',
        getFillColor: d => [...d.color, 90],
        pickable: false,
        updateTriggers: { getFillColor: colorYear },
      }),
      new ScatterplotLayer({
        id: 'event-dots',
        data: dest,
        getPosition: d => d.pos,
        getRadius: 5,
        radiusUnits: 'pixels',
        stroked: true,
        getLineColor: [255, 255, 255, 200],
        lineWidthUnits: 'pixels',
        getLineWidth: 1,
        getFillColor: d => [...d.color, 230],
        pickable: false,
        updateTriggers: { getFillColor: colorYear },
      }),
      new TextLayer({
        id: 'event-labels',
        data: dest,
        getPosition: d => d.pos,
        getText: d => d.title,
        getColor: [255, 255, 255, 235],
        getSize: 12,
        sizeUnits: 'pixels',
        billboard: true,
        fontWeight: 600,
        getTextAnchor: 'start',
        getAlignmentBaseline: 'center',
        getPixelOffset: [10, 0],
        outlineWidth: 2,
        outlineColor: [0, 0, 0, 220],
        fontSettings: { sdf: true },
        pickable: false,
        // Hide labels that would overlap; keep the highest-priority (biggest) ones.
        extensions: [new CollisionFilterExtension()],
        collisionEnabled: true,
        collisionGroup: 'event-labels',
        getCollisionPriority: d => d.approxPeople || 0,
        collisionTestProps: { sizeScale: 1 },
        updateTriggers: { getCollisionPriority: colorYear },
      }),
    ]
  }, [events, colorYear])

  const layers = [choropleth, ...routeLayers, ...eventLayers, glowLayer, particleLayer].filter(Boolean)

  const getTooltip = useCallback(() => null, [])
  // Background click (no feature picked) exits focus.
  const onClick = useCallback(info => {
    if (!info?.object) pickRef.current?.(null)
  }, [])

  return (
    <div className="map-wrap">
      <DeckGL
        viewState={viewState}
        onViewStateChange={e => setViewState(e.viewState)}
        controller={{ dragRotate: false }}
        layers={layers}
        getTooltip={getTooltip}
        onClick={onClick}
        style={{ background: 'radial-gradient(ellipse at 50% 40%, #0d1420 0%, #070a10 100%)' }}
      />
      {hover && hover.object && (
        <HoverCard hover={hover} popLookup={popLookup} colorYear={colorYear} flows={flows} />
      )}
      {flowHover && (
        <div className="flow-tip" style={{ left: flowHover.x, top: flowHover.y }}>
          <div
            className="ft-title"
            style={{ color: `rgb(${(flowHover.color || [255, 255, 255]).join(',')})` }}
          >
            {flowHover.title || 'Migration flow'}
          </div>
          {flowHover.people != null && (
            <div className="ft-val">≈ {fmtNum(flowHover.people)} people</div>
          )}
        </div>
      )}
    </div>
  )
}

// Pull the destination (after "→") or origin (before "→") name out of a flow title.
const FLOW_ID_RE = /^(?:real|est)-\d+-(\d{2})-(\d{2})$/
function flowEndpoint(title, which) {
  const parts = (title || '').split('→')
  const t = which === 'dest' ? parts[1] : parts[0]
  return t ? t.trim() : null
}

// Top-N distinct partner names for one direction, by people count.
function topPartners(flows, stateFips, direction, n = 3) {
  const seen = new Set()
  const out = []
  const ranked = flows
    .map(f => ({ f, m: FLOW_ID_RE.exec(f.id) }))
    .filter(x => x.m)
    .filter(x => (direction === 'out' ? x.m[1] : x.m[2]) === stateFips)
    .sort((a, b) => (b.f.people || 0) - (a.f.people || 0))
  for (const { f } of ranked) {
    const name = flowEndpoint(f.title, direction === 'out' ? 'dest' : 'origin')
    if (name && !seen.has(name)) { seen.add(name); out.push(name) }
    if (out.length >= n) break
  }
  return out
}

function HoverCard({ hover, popLookup, colorYear, flows }) {
  const fips = hover.object.properties.fips
  const rec = popLookup[fips]
  const name = rec?.name || hover.object.properties.name || 'Unknown'
  const pop = rec ? popAt(rec.pop, colorYear, rec._years) : null
  const dens = rec && rec.areaKm2 ? pop / rec.areaKm2 : null

  // Recent growth over the current decade — proxy for how recently people arrived.
  let growth = null
  if (rec && pop != null) {
    const prior = popAt(rec.pop, colorYear - 10, rec._years)
    if (prior != null && prior > 0) {
      const pct = ((pop - prior) / prior) * 100
      growth = { pct, up: pct >= 0 }
    }
  }

  // Migration partners for the current period. Use the state FIPS (first 2 digits)
  // so hovering a county still surfaces its state's partners.
  const stateFips = fips ? fips.slice(0, 2) : null
  const leaving = stateFips && flows ? topPartners(flows, stateFips, 'out') : []
  const arriving = stateFips && flows ? topPartners(flows, stateFips, 'in') : []

  return (
    <div className="tooltip" style={{ left: hover.x, top: hover.y }}>
      <div className="t-name">{name}</div>
      <div className="t-val">Pop {Math.round(colorYear)}: {pop ? fmtNum(pop) : '—'}</div>
      {dens != null && <div className="t-val">{dens < 1 ? dens.toFixed(2) : Math.round(dens)} / km²</div>}
      {rec && rec._years && rec._years.length > 1 && (
        <>
          <div className="t-val" style={{ marginTop: 6, fontSize: 10, opacity: 0.75 }}>Population over time</div>
          <PopSparkline rec={rec} colorYear={colorYear} />
        </>
      )}
      {growth && (
        <div className="t-growth" style={{ color: growth.up ? '#78dc96' : '#ff8a8a' }}>
          {growth.up ? '▲' : '▼'} {Math.abs(Math.round(growth.pct))}% since {Math.round(colorYear) - 10}
        </div>
      )}
      {(leaving.length > 0 || arriving.length > 0) && (
        <div className="t-flows">
          {leaving.length > 0 && (
            <div className="t-flow-line"><span className="t-flow-lbl">Leaving for:</span> {leaving.join(', ')}</div>
          )}
          {arriving.length > 0 && (
            <div className="t-flow-line"><span className="t-flow-lbl">Arriving from:</span> {arriving.join(', ')}</div>
          )}
        </div>
      )}
    </div>
  )
}

// Inline SVG sparkline of a region's population history, with a marker at the current year.
function PopSparkline({ rec, colorYear }) {
  const years = rec._years && rec._years.length ? rec._years : Object.keys(rec.pop).map(Number).sort((a, b) => a - b)
  const pts = years.map(y => [y, rec.pop[y]]).filter(p => p[1] > 0)
  if (pts.length < 2) return null
  const W = 190, H = 46, pad = 3, chartH = H - 12
  const minY = pts[0][0], maxY = pts[pts.length - 1][0]
  const maxV = Math.max(...pts.map(p => p[1]))
  const sx = y => pad + ((y - minY) / (maxY - minY || 1)) * (W - 2 * pad)
  const sy = v => (pad + chartH) - (v / maxV) * (chartH - pad)
  const line = pts.map((p, i) => `${i ? 'L' : 'M'}${sx(p[0]).toFixed(1)} ${sy(p[1]).toFixed(1)}`).join(' ')
  const area = `${line} L${sx(maxY).toFixed(1)} ${pad + chartH} L${sx(minY).toFixed(1)} ${pad + chartH} Z`
  const cy = Math.max(minY, Math.min(maxY, Math.round(colorYear)))
  const cv = popAt(rec.pop, cy, rec._years)
  const cx = sx(cy), cyy = sy(cv || 0)
  return (
    <svg width={W} height={H} style={{ display: 'block', marginTop: 3 }}>
      <path d={area} fill="rgba(92,200,255,0.16)" />
      <path d={line} fill="none" stroke="#5cc8ff" strokeWidth="1.5" strokeLinejoin="round" />
      <line x1={cx} y1={pad} x2={cx} y2={pad + chartH} stroke="rgba(255,255,255,0.35)" strokeWidth="1" />
      <circle cx={cx} cy={cyy} r="2.6" fill="#fff" stroke="#5cc8ff" strokeWidth="1.5" />
      <text x={pad} y={H - 1} fontSize="8" fill="#9aa7b8">{minY}</text>
      <text x={W - pad} y={H - 1} fontSize="8" fill="#9aa7b8" textAnchor="end">{maxY}</text>
    </svg>
  )
}
