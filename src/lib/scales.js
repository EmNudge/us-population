// Color + interpolation helpers for the density choropleth.

// Sequential palette for population density (people / km²), interpreted on a log scale.
// Dark teal (empty) -> green -> yellow -> orange -> red (dense city cores).
const DENSITY_STOPS = [
  { t: 0.0, c: [12, 28, 42] },     // near-empty
  { t: 0.18, c: [23, 74, 92] },
  { t: 0.38, c: [30, 130, 110] },
  { t: 0.56, c: [120, 180, 70] },
  { t: 0.72, c: [235, 200, 70] },
  { t: 0.86, c: [232, 130, 45] },
  { t: 1.0, c: [210, 45, 40] },    // dense
]

function lerp(a, b, t) { return a + (b - a) * t }

function lerpColor(c0, c1, t) {
  return [
    Math.round(lerp(c0[0], c1[0], t)),
    Math.round(lerp(c0[1], c1[1], t)),
    Math.round(lerp(c0[2], c1[2], t)),
  ]
}

// density in people/km². Log-normalized: 0.05/km² (frontier) .. ~4000/km² (Manhattan).
const LOG_MIN = Math.log10(0.05)
const LOG_MAX = Math.log10(4000)

export function densityColor(density, alpha = 205) {
  if (!density || density <= 0) return [10, 16, 24, 140]
  const l = Math.log10(density)
  let t = (l - LOG_MIN) / (LOG_MAX - LOG_MIN)
  t = Math.max(0, Math.min(1, t))
  // find stop bracket
  for (let i = 1; i < DENSITY_STOPS.length; i++) {
    if (t <= DENSITY_STOPS[i].t) {
      const a = DENSITY_STOPS[i - 1], b = DENSITY_STOPS[i]
      const localT = (t - a.t) / (b.t - a.t)
      const [r, g, bl] = lerpColor(a.c, b.c, localT)
      return [r, g, bl, alpha]
    }
  }
  const last = DENSITY_STOPS[DENSITY_STOPS.length - 1].c
  return [last[0], last[1], last[2], alpha]
}

// CSS gradient string for the legend.
export function densityGradientCss() {
  return 'linear-gradient(90deg, ' +
    DENSITY_STOPS.map(s => `rgb(${s.c.join(',')}) ${Math.round(s.t * 100)}%`).join(', ') + ')'
}

// Interpolate a per-region population value at a fractional year.
// Works with irregular year keys — decade steps early on, yearly steps in the
// modern era — by bracketing `year` between the two nearest available keys.
// Pass a pre-sorted `years` array (ascending) to avoid re-sorting every call.
export function popAt(popByYear, year, years) {
  if (!popByYear) return 0
  const ys = years || Object.keys(popByYear).map(Number).sort((a, b) => a - b)
  const n = ys.length
  if (!n) return 0
  if (year <= ys[0]) return popByYear[ys[0]]
  if (year >= ys[n - 1]) return popByYear[ys[n - 1]]
  // binary search for the largest key <= year
  let lo = 0, hi = n - 1
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1
    if (ys[mid] <= year) lo = mid
    else hi = mid
  }
  const a = ys[lo], b = ys[hi]
  const vA = popByYear[a], vB = popByYear[b]
  return lerp(vA, vB, (year - a) / (b - a))
}

export function fmtNum(n) {
  if (n == null) return '—'
  if (n >= 1e6) return (n / 1e6).toFixed(n >= 1e7 ? 0 : 1) + 'M'
  if (n >= 1e3) return (n / 1e3).toFixed(0) + 'K'
  return Math.round(n).toLocaleString()
}
