// Where each star and each speck of dust sits in the three figures the constellation can draw.
// Seeded, so a page keeps its place between openings and the same brain looks the same every time.

export type ConstellationShape = 'brain' | 'galaxy' | 'planet'
export type Vec3 = [number, number, number]

export const CONSTELLATION_SHAPES: readonly ConstellationShape[] = ['brain', 'galaxy', 'planet']
export const CONSTELLATION_DUST = 3200
/** Scope bands the figures know; more scopes share them. */
export const CONSTELLATION_BANDS = 5

type Random = { next: () => number; gauss: () => number }

export function seededRandom(seed: number): Random {
  let state = Math.max(1, Math.floor(seed) % 2147483647)
  const next = (): number => {
    state = (state * 16807) % 2147483647
    return state / 2147483647
  }
  const gauss = (): number => {
    let u = 0
    let v = 0
    while (u === 0) {
      u = next()
    }
    while (v === 0) {
      v = next()
    }
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v)
  }
  return { next, gauss }
}

/** A stable seed from a page id, so its star doesn't move when other pages come and go. */
export function seedOf(text: string): number {
  let hash = 2166136261
  for (let i = 0; i < text.length; i++) {
    hash = Math.imul(hash ^ text.charCodeAt(i), 16777619)
  }
  return (hash >>> 0) % 2147483646 || 1
}

function unit(r: Random): Vec3 {
  const v: Vec3 = [r.gauss(), r.gauss(), r.gauss()]
  const length = Math.hypot(...v) || 1
  return [v[0] / length, v[1] / length, v[2] / length]
}

function near(center: Vec3, spread: number, r: Random): Vec3 {
  const v: Vec3 = [
    center[0] + r.gauss() * spread,
    center[1] + r.gauss() * spread,
    center[2] + r.gauss() * spread
  ]
  const length = Math.hypot(...v) || 1
  return [v[0] / length, v[1] / length, v[2] / length]
}

// Brain: two hemispheres with a flat inner face and folds, then cerebellum and stem.
function cortex(dir: Vec3, side: number, r: Random): Vec3 {
  const [dx, dy, dz] = dir
  const a = Math.atan2(dz, dx)
  const b = Math.acos(Math.max(-1, Math.min(1, dy)))
  const fold = Math.sin(a * 7 + Math.sin(b * 5) * 2.2) * Math.cos(b * 6 + Math.sin(a * 4) * 1.6)
  const radius = (1 + 0.07 * fold) * (0.97 + 0.03 * r.next())
  let x = dx * 0.5 * radius
  let y = dy * 0.6 * radius
  const z = dz * 0.86 * radius
  if (x * side < 0) {
    x *= 0.25
  }
  if (y < -0.25) {
    y = -0.25 + (y + 0.25) * 0.55
  }
  return [x + side * 0.42, y + 0.08, z]
}

const LOBES: readonly Vec3[] = [
  [0, 0.7, 0.7],
  [0.9, 0.1, -0.2],
  [0.3, 0.5, -0.8],
  [0.8, -0.4, 0.5],
  [-0.2, 0.8, 0]
]

function brainDust(r: Random): Vec3 {
  const kind = r.next()
  if (kind < 0.09) {
    const t = unit(r)
    return [
      t[0] * 0.38,
      -0.42 + t[1] * 0.17 - Math.abs(Math.sin(t[1] * 18)) * 0.02,
      -0.6 + t[2] * 0.24
    ]
  }
  if (kind < 0.12) {
    const t = r.next()
    const a = r.next() * 2 * Math.PI
    return [Math.cos(a) * 0.08, -0.4 - t * 0.55, -0.32 - t * 0.05 + Math.sin(a) * 0.08]
  }
  return cortex(unit(r), r.next() < 0.5 ? -1 : 1, r)
}

function brainStar(band: number, r: Random): Vec3 {
  const side = band % 2 ? 1 : -1
  const dir = near(LOBES[band % LOBES.length], 0.5, r)
  dir[0] = Math.abs(dir[0]) * side
  return cortex(dir, side, r)
}

// Galaxy: one arm per band around a bright core.
function arm(index: number, spread: number, r: Random): Vec3 {
  const t = r.next() ** 0.75
  const angle =
    (index * 2 * Math.PI) / CONSTELLATION_BANDS + t * 3.6 + r.gauss() * spread * (1 - t * 0.4)
  const radius = 0.1 + t * 1.15
  return [
    Math.cos(angle) * radius + r.gauss() * 0.04,
    r.gauss() * 0.05 * (1.2 - t),
    Math.sin(angle) * radius + r.gauss() * 0.04
  ]
}

function galaxyDust(r: Random): Vec3 {
  if (r.next() < 0.2) {
    const v = unit(r)
    const radius = r.next() ** 2 * 0.32
    return [v[0] * radius, v[1] * radius * 0.6, v[2] * radius]
  }
  return arm(Math.floor(r.next() * CONSTELLATION_BANDS), 0.28, r)
}

// Planet: latitude bands on a sphere and a tilted ring.
function tilt([x, y, z]: Vec3): Vec3 {
  const c = Math.cos(0.42)
  const s = Math.sin(0.42)
  return [x, y * c - z * s, y * s + z * c]
}

function planetDust(r: Random): Vec3 {
  if (r.next() < 0.45) {
    const a = r.next() * 2 * Math.PI
    const radius = 1.05 + r.next() ** 1.6 * 0.55
    return tilt([Math.cos(a) * radius, r.gauss() * 0.012, Math.sin(a) * radius])
  }
  const v = unit(r)
  return [v[0] * 0.72, v[1] * 0.72, v[2] * 0.72]
}

function planetStar(band: number, r: Random): Vec3 {
  const lat = (band / (CONSTELLATION_BANDS - 1) - 0.5) * 2.2 + r.gauss() * 0.12
  const a = r.next() * 2 * Math.PI
  return [
    Math.cos(lat) * Math.cos(a) * 0.74,
    Math.sin(lat) * 0.74,
    Math.cos(lat) * Math.sin(a) * 0.74
  ]
}

const DUST: Record<ConstellationShape, (r: Random) => Vec3> = {
  brain: brainDust,
  galaxy: galaxyDust,
  planet: planetDust
}
const STAR: Record<ConstellationShape, (band: number, r: Random) => Vec3> = {
  brain: brainStar,
  galaxy: (band, r) => arm(band, 0.12, r),
  planet: planetStar
}

export function dustPositions(shape: ConstellationShape, count = CONSTELLATION_DUST): Vec3[] {
  const r = seededRandom(11)
  return Array.from({ length: count }, () => DUST[shape](r))
}

export function starPosition(shape: ConstellationShape, band: number, id: string): Vec3 {
  return STAR[shape](band % CONSTELLATION_BANDS, seededRandom(seedOf(`${shape}:${id}`)))
}
