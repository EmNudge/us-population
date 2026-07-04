import { useMemo, useState } from 'react'
import { fmtNum, popAt } from '../lib/scales'

// LEFT: active migration stories — why people are moving and from where.
export function EventsPanel({ events, year, compact }) {
  const active = events
    .filter(e => year >= e.startYear - 0.5 && year <= e.endYear + 0.5)
    .sort((a, b) => (b.approxPeople || 0) - (a.approxPeople || 0))

  return (
    <div className={`side left${compact ? ' compact' : ''}`}>
      <h2>Why people are moving · {Math.round(year)}</h2>
      {active.length === 0 && (
        <div className="empty">No major documented migration wave is peaking this year. Scrub the timeline to eras like the 1850s (Irish Famine), 1849 (Gold Rush), or 1916–1970 (Great Migration).</div>
      )}
      {active.map(e => (
        <div key={e.id} className="event-card">
          <div className="yr">{e.startYear}–{e.endYear}</div>
          <div className="title">{e.title}</div>
          <div className="sum">{e.summary}</div>
          {e.approxPeople ? <div className="people">≈ {fmtNum(e.approxPeople)} people · {(e.originRegions || []).join(', ')} → {(e.destinationRegions || []).join(', ')}</div> : null}
          {e.causes && e.causes.length > 0 && (
            <ul className="causes">{e.causes.slice(0, 4).map((c, i) => <li key={i}>{c}</li>)}</ul>
          )}
        </div>
      ))}
    </div>
  )
}

// LEFT-BOTTOM (modern era only): the biggest moves happening right now.
export function FlowBoardPanel({ flows, year, focused, demographic }) {
  const [hoverKey, setHoverKey] = useState(null)
  const top = [...flows]
    .sort((a, b) => (b.people || 0) - (a.people || 0))
    .slice(0, 6)
  const max = top.length ? top[0].people : 1
  const demoTotal = demographic ? demographic.buckets.reduce((s, b) => s + (b.people || 0), 0) : 0
  const hovered = demographic ? demographic.buckets.find(b => b.key === hoverKey) : null
  return (
    <div className="flow-board">
      <h2>{focused ? 'Top county moves' : 'Top moves in the US'} · {Math.round(year)}</h2>
      {top.length === 0 && <div className="empty">No flow data for this year.</div>}
      {top.map((f, i) => (
        <div key={f.id || i} className="move-row">
          <span className="mv-rank">{i + 1}</span>
          <span className="mv-title">{f.title}</span>
          <span className="mv-bar" style={{ width: `${Math.max(8, (f.people / max) * 90)}px`, background: `rgb(${(f.color || [120, 220, 150]).join(',')})` }} />
          <span className="mv-num">{fmtNum(f.people)}</span>
        </div>
      ))}
      {demographic && (
        <div className="demo-split">
          <div className="demo-label">
            {hovered ? (
              <span className="demo-readout">
                <i style={{ background: hovered.color }} />
                <b>{hovered.key}</b> · {fmtNum(hovered.people)} · {demoTotal ? Math.round((hovered.people / demoTotal) * 100) : 0}%
              </span>
            ) : (
              <>Who's moving · {demographic.label}</>
            )}
          </div>
          <div className="demo-bars">
            {demographic.buckets.map(b => (
              <div
                key={b.key}
                className={`demo-seg${hoverKey && hoverKey !== b.key ? ' dim' : ''}${hoverKey === b.key ? ' on' : ''}`}
                title={`${b.key}: ${fmtNum(b.people)}`}
                onMouseEnter={() => setHoverKey(b.key)}
                onMouseLeave={() => setHoverKey(null)}
                style={{ flexGrow: b.people, background: b.color }}
              />
            ))}
          </div>
          <div className="demo-legend">
            {demographic.buckets.map(b => (
              <span
                key={b.key}
                className={`demo-key${hoverKey === b.key ? ' on' : ''}`}
                onMouseEnter={() => setHoverKey(b.key)}
                onMouseLeave={() => setHoverKey(null)}
              ><i style={{ background: b.color }} />{b.key}</span>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}

// A compact league table needs single-line labels; shorten the verbose ones
// but keep the canonical name (used as a stable React key + title tooltip).
const SHORT_NAMES = {
  'China (incl. Taiwan/Hong Kong)': 'China',
  'Dominican Republic': 'Dominican Rep.',
  'Russia (incl. Poland, Jewish emigres)': 'Russia',
  'Austria-Hungary': 'Austria-Hungary',
  'Scandinavia (Sweden, Norway, Denmark)': 'Scandinavia',
  'United Kingdom (Great Britain)': 'United Kingdom',
}
const shortName = name => SHORT_NAMES[name] || name

// Layout constants for the animated slot table.
const SLOTS = 8            // fixed number of visible ranks
const ROW_H = 28           // px per rank (drives translateY + container height)
const BAR_MAX = 90         // px, widest bar

// RIGHT-BOTTOM: fastest-growing states this period — biggest population gains
// by raw numbers and by percent. Shares the scrollable right column and updates
// live as the timeline is scrubbed.
export function GrowthPanel({ states, year, annualFrom }) {
  const board = useMemo(() => {
    if (!states) return null
    const nowYear = Math.round(year)
    // Year-over-year in the modern (annual) era, decade-over-decade before it.
    const prevYear = nowYear >= (annualFrom || Infinity) ? nowYear - 1 : nowYear - 10

    const rows = []
    for (const fips in states) {
      const rec = states[fips]
      if (!rec || !rec.pop) continue
      const prev = popAt(rec.pop, prevYear, rec._years)
      const now = popAt(rec.pop, nowYear, rec._years)
      if (!prev || prev <= 0 || now <= 0) continue
      const rawGain = now - prev
      rows.push({ fips, name: rec.name, rawGain, pctGain: (rawGain / prev) * 100 })
    }
    if (rows.length === 0) return { prevYear, byRaw: [], byPct: [] }

    const byRaw = [...rows].sort((a, b) => b.rawGain - a.rawGain).slice(0, 5)
    const byPct = [...rows].sort((a, b) => b.pctGain - a.pctGain).slice(0, 5)
    return { prevYear, byRaw, byPct }
  }, [states, year, annualFrom])

  if (!board) return null
  const empty = board.byRaw.length === 0

  return (
    <div className="growth-board">
      <h3>Fastest-growing states</h3>
      <div className="growth-sub">Population change since {board.prevYear}</div>
      {empty ? (
        <div className="growth-none">—</div>
      ) : (
        <div className="growth-cols">
          <div className="growth-col">
            <div className="growth-colhead">Biggest gains · raw</div>
            {board.byRaw.map(r => (
              <div key={r.fips} className="growth-row">
                <span className="g-name" title={r.name}>{r.name}</span>
                <span className="g-fig">+{fmtNum(r.rawGain)}</span>
              </div>
            ))}
          </div>
          <div className="growth-col">
            <div className="growth-colhead">Biggest gains · %</div>
            {board.byPct.map(r => (
              <div key={r.fips} className="growth-row">
                <span className="g-name" title={r.name}>{r.name}</span>
                <span className="g-fig">+{r.pctGain.toFixed(1)}%</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}

// RIGHT: immigration composition — where new arrivals are coming from this decade.
export function ImmigrationPanel({ immigration, year, states, annualFrom }) {
  // Clamp to the latest decade present in the data (records run 1820s–2010s).
  const maxDecade = immigration.reduce((m, r) => Math.max(m, r.decade), 0)
  const decade = Math.min(Math.floor(year / 10) * 10, maxDecade)

  // Every country that ever appears — rendered once with a STABLE key so React
  // reuses each DOM node across decades and CSS transitions animate the moves.
  const allCountries = useMemo(() => {
    const set = new Set()
    for (const r of immigration) set.add(r.origin_country_or_region || r.origin)
    return Array.from(set)
  }, [immigration])

  // Rank + value for the countries in the top SLOTS of the current decade.
  const current = immigration
    .filter(r => r.decade === decade)
    .sort((a, b) => (b.approx_number || 0) - (a.approx_number || 0))
    .slice(0, SLOTS)
  const max = current.length ? Math.max(...current.map(r => r.approx_number || 0)) : 1
  const ranked = new Map()
  current.forEach((r, i) => {
    const name = r.origin_country_or_region || r.origin
    ranked.set(name, {
      rank: i,
      value: r.approx_number || 0,
      width: Math.max(5, ((r.approx_number || 0) / max) * BAR_MAX),
    })
  })
  const notes = current.length ? current[0].notes : null

  return (
    <div className="side right">
      <h2>Immigration by origin · {decade}s</h2>
      {current.length === 0 && (
        <div className="empty">No decade-level immigration-by-origin data for the {decade}s (federal records begin in 1820).</div>
      )}
      {current.length > 0 && (
        <div className="immig-table" style={{ height: SLOTS * ROW_H }}>
          {allCountries.map(name => {
            const info = ranked.get(name)
            const visible = !!info
            // Visible rows slide to their rank; departed rows fade + drop below.
            const y = visible ? info.rank * ROW_H : SLOTS * ROW_H
            return (
              <div
                key={name}
                className="immig-row"
                style={{ transform: `translateY(${y}px)`, opacity: visible ? 1 : 0 }}
                aria-hidden={!visible}
              >
                <span className="lbl" title={name}>{shortName(name)}</span>
                <span className="bar" style={{ width: `${visible ? info.width : 0}px` }} />
                <span className="num">{visible ? fmtNum(info.value) : ''}</span>
              </div>
            )
          })}
        </div>
      )}
      {/* Fixed-height notes so the leaderboard below never shifts as you scrub. */}
      <div className="immig-notes">{notes}</div>
      <GrowthPanel states={states} year={year} annualFrom={annualFrom} />
    </div>
  )
}
