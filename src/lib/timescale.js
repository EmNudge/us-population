// Non-linear time axis ("time dilation").
// Data-rich eras get a larger share of the scrubber AND play back more slowly;
// data-sparse early years are compressed and pass quickly. Weight = relative
// screen-space (and inverse playback speed) per year for each era.
const SEGMENTS = [
  { from: 1790, to: 1900, w: 1.0 },   // sparse: decade counts only
  { from: 1900, to: 1970, w: 2.0 },   // county decade data, richer events
  { from: 1970, to: 1990, w: 3.5 },   // more events, approaching annual
  { from: 1990, to: 2005, w: 6.0 },   // annual population estimates
  { from: 2005, to: 2035, w: 11.0 },  // annual pop + real flows + drill-down + demographics
]

export function makeTimeScale(minYear, maxYear) {
  // Clip the template segments to [minYear, maxYear] and guarantee full contiguous cover.
  let segs = []
  for (const s of SEGMENTS) {
    const from = Math.max(s.from, minYear), to = Math.min(s.to, maxYear)
    if (to > from) segs.push({ from, to, w: s.w })
  }
  if (!segs.length) segs = [{ from: minYear, to: maxYear, w: 1 }]
  if (segs[0].from > minYear) segs.unshift({ from: minYear, to: segs[0].from, w: segs[0].w })
  if (segs[segs.length - 1].to < maxYear) segs.push({ from: segs[segs.length - 1].to, to: maxYear, w: segs[segs.length - 1].w })

  let total = 0
  const cum = segs.map(s => { const start = total; total += (s.to - s.from) * s.w; return { ...s, start } })

  const yearToPos = (year) => {
    year = Math.max(minYear, Math.min(maxYear, year))
    for (const s of cum) if (year <= s.to) return (s.start + (year - s.from) * s.w) / total
    return 1
  }
  const posToYear = (pos) => {
    const target = Math.max(0, Math.min(1, pos)) * total
    for (const s of cum) {
      const len = (s.to - s.from) * s.w
      if (target <= s.start + len) return s.from + (target - s.start) / s.w
    }
    return maxYear
  }
  const weightAt = (year) => {
    for (const s of segs) if (year >= s.from && year <= s.to) return s.w
    return segs[segs.length - 1].w
  }
  return { minYear, maxYear, total, yearToPos, posToYear, weightAt }
}
