const SPEEDS = [0.5, 1, 2, 4]

const TICK_YEARS = [1790, 1820, 1850, 1880, 1910, 1940, 1970, 1990, 2000, 2010, 2020]

export default function Timeline({
  minYear, maxYear, timescale, year, playing, speed, level, showDensity, showFlows, granularity,
  onScrub, onTogglePlay, onSpeed, onLevel, onToggleDensity, onToggleFlows,
}) {
  // Position along the (possibly dilated) axis, in 0..1.
  const toPos = y => timescale ? timescale.yearToPos(y) : (y - minYear) / (maxYear - minYear)
  const fromPos = p => timescale ? timescale.posToYear(p) : minYear + p * (maxYear - minYear)
  const pct = toPos(year) * 100
  const ticks = TICK_YEARS.filter(y => y >= minYear && y <= maxYear)

  return (
    <div className="timeline">
      <div className="row">
        <button className="play-btn" onClick={onTogglePlay} title={playing ? 'Pause' : 'Play'}>
          {playing ? '❚❚' : '▶'}
        </button>
        <div className="year-display">
          <div className="big">{Math.round(year)}</div>
          <div className="small">{decadeLabel(year)}</div>
        </div>
        <div className="scrub">
          <div className="track" />
          <div className="fill" style={{ width: `${pct}%` }} />
          <input
            type="range"
            min={0}
            max={1000}
            step={1}
            value={toPos(year) * 1000}
            onChange={e => onScrub(fromPos(parseFloat(e.target.value) / 1000))}
          />
          <div className="ticks">
            {ticks.map(d => (
              <div key={d} className="tick" style={{ left: `${toPos(d) * 100}%` }}>
                {d}
              </div>
            ))}
          </div>
        </div>
      </div>

      <div className="controls">
        <div className="grp">
          <span>Level</span>
          <div className="seg">
            <button className={level === 'states' ? 'on' : ''} onClick={() => onLevel('states')}>States</button>
            <button className={level === 'counties' ? 'on' : ''} onClick={() => onLevel('counties')}>Counties</button>
          </div>
        </div>
        <div className="grp">
          <span>Speed</span>
          <div className="speed">
            {SPEEDS.map(s => (
              <button key={s} className={speed === s ? 'on' : ''} onClick={() => onSpeed(s)}>{s}×</button>
            ))}
          </div>
        </div>
        <label className="chk grp">
          <input type="checkbox" checked={showDensity} onChange={onToggleDensity} /> Density
        </label>
        <label className="chk grp">
          <input type="checkbox" checked={showFlows} onChange={onToggleFlows} /> Migration flows
        </label>
        {granularity && (
          <span className={`gran-badge ${granularity.real ? 'real' : ''}`}>
            <span className="gran-dot" /> {granularity.label}
          </span>
        )}
      </div>
    </div>
  )
}

function decadeLabel(year) {
  const d = Math.floor(year / 10) * 10
  return `${d}s`
}
