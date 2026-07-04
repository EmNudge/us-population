import { densityGradientCss } from '../lib/scales'

const FLOW_TYPES = [
  { c: '120,220,150', label: 'real IRS flows (2005–22)' },
  { c: '95,175,225', label: 'modeled from census (pre-2005)' },
  { c: '255,196,84', label: 'named historic migrations' },
]

export default function Legend({ level }) {
  return (
    <div className="legend">
      <h3>Population density · {level === 'states' ? 'by state' : 'by county'}</h3>
      <div className="grad" style={{ background: densityGradientCss() }} />
      <div className="grad-labels">
        <span>frontier</span>
        <span>rural</span>
        <span>city</span>
      </div>
      <div className="flow-legend">
        {FLOW_TYPES.map(t => (
          <div key={t.label} className="flow-key">
            <span className="dot" style={{ background: `rgb(${t.c})`, boxShadow: `0 0 6px rgb(${t.c})` }} />
            <span>{t.label}</span>
          </div>
        ))}
      </div>
    </div>
  )
}
