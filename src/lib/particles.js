// Particle-flow engine. Given a set of active flows (origin -> destination with a
// magnitude), it maintains animated particles that stream along curved arcs.
// Positions are recomputed every animation frame (cheap: we cap the total count).

const MAX_PARTICLES = 2200
const PARTICLE_SPEED = 0.28 // fraction of arc per second at 1x

// Perpendicular-offset quadratic bezier so flows bow outward instead of straight lines.
function arcPoint(src, tgt, ctrl, t) {
  const mt = 1 - t
  return [
    mt * mt * src[0] + 2 * mt * t * ctrl[0] + t * t * tgt[0],
    mt * mt * src[1] + 2 * mt * t * ctrl[1] + t * t * tgt[1],
  ]
}

function controlPoint(src, tgt) {
  const mx = (src[0] + tgt[0]) / 2
  const my = (src[1] + tgt[1]) / 2
  const dx = tgt[0] - src[0]
  const dy = tgt[1] - src[1]
  const len = Math.hypot(dx, dy) || 1
  // bow amount scales with distance, capped
  const bow = Math.min(len * 0.22, 6)
  // perpendicular (rotate 90°)
  return [mx + (-dy / len) * bow, my + (dx / len) * bow]
}

// Deterministic pseudo-random in [0,1) from an integer seed (fract of sine hash).
// Stable frame to frame (unlike Math.random) so the fanned-out streams don't shimmer.
function hashRand(seed) {
  const x = Math.sin(seed * 12.9898 + 78.233) * 43758.5453
  return x - Math.floor(x)
}

// State-to-state centroids are coarse: spread particles across a metro-sized area so
// the stream fans out of a region rather than a single pixel. County flows are already
// specific, so keep them tight.
function spreadForKind(kind) {
  return kind === 'county' ? 0.12 : 0.9
}

// A jittered point around `pt` within `radius` (degrees), with a radial falloff so
// more particles cluster near the centroid and fewer at the edges (organic, not a blob).
// Uses two deterministic seeds for angle + radius.
function jitterPoint(pt, radius, seedA, seedB) {
  const angle = hashRand(seedA) * Math.PI * 2
  // pow > 0.5 biases the distribution toward the center (0.5 would be uniform disk).
  const r = radius * Math.pow(hashRand(seedB), 1.4)
  return [pt[0] + Math.cos(angle) * r, pt[1] + Math.sin(angle) * r]
}

// Build the particle array for a single flow. `seedBase` decorrelates jitter between
// flows; `n` is the particle count. Shared by both the stateless buildParticleSet and
// the persistent pool so streams look identical however they're created.
function buildFlowParticles(f, seedBase, n) {
  const spread = spreadForKind(f.kind)
  const out = []
  for (let k = 0; k < n; k++) {
    // Give each particle its own jittered origin & destination so the stream fans
    // out of an area around the centroid instead of emanating from one pixel.
    const seed = seedBase + k
    const src = jitterPoint(f.source, spread, seed * 2 + 1, seed * 2 + 2)
    const tgt = jitterPoint(f.target, spread, seed * 2 + 7, seed * 2 + 11)
    const ctrl = controlPoint(src, tgt)
    out.push({
      flow: seedBase,
      src,
      tgt,
      ctrl,
      color: f.color,
      // stagger phase and slightly vary speed so the stream looks organic
      phase: ((k / n + Math.sin(seedBase * 0.098 + k) * 0.03) % 1 + 1) % 1,
      speed: PARTICLE_SPEED * (0.75 + ((k * 7 + seedBase * 3) % 10) / 20),
      pos: src,
      galpha: 1,
    })
  }
  return out
}

// How many particles a flow earns given its weight and the set's total weight.
function particleCount(weight, totalW) {
  let n = Math.round((weight / totalW) * MAX_PARTICLES)
  return Math.max(3, Math.min(n, 400))
}

export function buildParticleSet(flows) {
  const particles = []
  if (!flows || !flows.length) return { particles }

  // Allocate particle budget proportional to sqrt(people) so small flows still show.
  const weights = flows.map(f => Math.sqrt(Math.max(f.people || 1, 1)))
  const totalW = weights.reduce((a, b) => a + b, 0) || 1

  flows.forEach((f, i) => {
    const n = particleCount(weights[i], totalW)
    const ps = buildFlowParticles(f, i * 131, n)
    for (const p of ps) particles.push(p)
  })
  // hard cap
  if (particles.length > MAX_PARTICLES) particles.length = MAX_PARTICLES
  return { particles }
}

// Advance particles by dt seconds (scaled by playback speed). Mutates in place.
export function advanceParticles(set, dt) {
  if (!set || !set.particles) return
  for (const p of set.particles) {
    p.phase += p.speed * dt
    if (p.phase >= 1) p.phase -= 1
    // ease so particles cluster/accelerate mid-arc a touch
    p.pos = arcPoint(p.src, p.tgt, p.ctrl, p.phase)
  }
}

// Head-of-arc opacity: fade particles in at origin and out at destination.
export function particleAlpha(phase) {
  const fadeIn = Math.min(phase / 0.12, 1)
  const fadeOut = Math.min((1 - phase) / 0.12, 1)
  return Math.min(fadeIn, fadeOut)
}

// ---------------------------------------------------------------------------
// Persistent, keyed particle pool with cross-year fade in / out.
//
// The active flow SET changes every year (each real flow's id embeds its year),
// but a given state-pair keeps a stable `${kind}:${title}` across years. Keying
// the pool by that means a flow that continues year-to-year keeps its exact
// particles (no reset / pop), while flows that truly appear or disappear fade
// their whole stream in or out over FADE_SECONDS.
// ---------------------------------------------------------------------------

const FADE_SECONDS = 0.6

export function createPool() {
  return { groups: new Map(), particles: [] }
}

// Year-independent identity for a flow: the same state-pair maps here across years.
function flowKey(f) {
  return `${f.kind}:${f.title}`
}

// Stable non-negative integer seed from the key string, so a group's jitter is
// deterministic and identical however/whenever it is (re)created.
function keySeed(key) {
  let h = 2166136261
  for (let i = 0; i < key.length; i++) {
    h ^= key.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return (h >>> 0) % 1000000
}

function sameColor(a, b) {
  return a && b && a[0] === b[0] && a[1] === b[1] && a[2] === b[2]
}

// Diff `flows` against the pool, advance fades + phases, and return the flat list
// of particles to render. `dt` is wall-clock seconds (drives the fade); `phaseDt`
// is the playback-scaled step used to advance particle position (defaults to dt).
export function syncParticles(pool, flows, dt, phaseDt = dt) {
  if (!pool) return []
  const groups = pool.groups
  const incoming = flows || []

  // Weights mirror buildParticleSet so a newly created group gets the same count
  // it would have had in the old stateless build for that year.
  const weights = incoming.map(f => Math.sqrt(Math.max(f.people || 1, 1)))
  const totalW = weights.reduce((a, b) => a + b, 0) || 1

  const seen = new Set()
  incoming.forEach((f, i) => {
    const key = flowKey(f)
    seen.add(key)
    let g = groups.get(key)
    if (g) {
      // Continuing flow: keep its particles streaming untouched, just re-target to
      // fully visible and refresh colour (demographic lens / county recolours).
      g.target = 1
      if (!sameColor(g.color, f.color)) {
        g.color = f.color
        for (const p of g.particles) p.color = f.color
      }
    } else {
      // New flow: build its stream with the same jitter/bezier logic as before and
      // start it invisible so it fades in.
      const n = particleCount(weights[i], totalW)
      groups.set(key, {
        key,
        color: f.color,
        alpha: 0,
        target: 1,
        particles: buildFlowParticles(f, keySeed(key), n),
      })
    }
  })

  // Flows no longer present start fading out.
  for (const g of groups.values()) {
    if (!seen.has(g.key)) g.target = 0
  }

  const fadeStep = FADE_SECONDS > 0 ? dt / FADE_SECONDS : 1
  const out = pool.particles
  out.length = 0
  for (const g of groups.values()) {
    if (g.alpha < g.target) g.alpha = Math.min(g.target, g.alpha + fadeStep)
    else if (g.alpha > g.target) g.alpha = Math.max(g.target, g.alpha - fadeStep)
    // Fully faded-out departed group: drop it (bounds the pool size).
    if (g.alpha <= 0 && g.target === 0) {
      groups.delete(g.key)
      continue
    }
    for (const p of g.particles) {
      p.phase += p.speed * phaseDt
      if (p.phase >= 1) p.phase -= 1
      p.pos = arcPoint(p.src, p.tgt, p.ctrl, p.phase)
      p.galpha = g.alpha
      out.push(p)
    }
  }
  return out
}
