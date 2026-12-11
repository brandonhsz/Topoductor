// Draws the constellation on a canvas: dust that shapes the figure, one glowing star per page, the
// waiting proposals on an outer orbit. Imperative on purpose; React only mounts it and reads hovers.
import {
  CONSTELLATION_DUST,
  dustPositions,
  seedOf,
  starPosition,
  type ConstellationShape,
  type Vec3
} from './brain-constellation-figures'

export type ConstellationStar = {
  id: string
  band: number
  color: string
  /** 0 (long unchecked) to 1 (just checked): brighter and larger when fresh. */
  freshness: number
}

export type ConstellationHover = { id: string; x: number; y: number } | null

// The constellation is its own night scene; these hues only exist inside it.
export const CONSTELLATION_DUST_COLOR = '#9aa4ff'
export const CONSTELLATION_WAITING_COLOR = '#ffcf6b'

type Body = { p: Vec3; to: Vec3; tw: number }
type StarBody = Body &
  ConstellationStar & { screen?: { x: number; y: number; z: number; s: number } }

const PICK_RADIUS = 14
const scatter = (index: number): Vec3 => {
  const a = ((index * 2654435761) % 6283) / 1000
  return [Math.cos(a) * 2.6, Math.sin(a * 1.7) * 2.6, Math.sin(a) * 2.6]
}

export class BrainConstellationScene {
  private readonly ctx: CanvasRenderingContext2D
  private readonly sprites = new Map<string, HTMLCanvasElement>()
  private readonly dust: Body[]
  private stars: StarBody[] = []
  private placed = false
  private shape: ConstellationShape = 'brain'
  private waiting = 0
  private yaw = 0.6
  private pitch = -0.18
  private width = 0
  private height = 0
  private frame = 0
  private last = 0
  private drag: { x: number; y: number } | null = null
  private hovered: StarBody | null = null
  private readonly resize: ResizeObserver
  spin: boolean

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly still: boolean,
    private readonly onHover: (hover: ConstellationHover) => void
  ) {
    const ctx = canvas.getContext('2d')
    if (!ctx) {
      throw new Error('2D canvas unavailable')
    }
    this.ctx = ctx
    this.spin = !still
    this.dust = Array.from({ length: CONSTELLATION_DUST }, (_, i) => ({
      p: scatter(i),
      to: [0, 0, 0],
      tw: ((i * 7919) % 628) / 100
    }))
    this.resize = new ResizeObserver(() => this.measure())
    this.resize.observe(canvas)
    this.measure()
    this.retarget()
    for (const body of this.dust) {
      body.p = [...body.to]
    }
    canvas.addEventListener('pointerdown', this.pointerDown)
    canvas.addEventListener('pointermove', this.pointerMove)
    canvas.addEventListener('pointerup', this.pointerUp)
    canvas.addEventListener('pointerleave', this.pointerLeave)
    this.frame = requestAnimationFrame(this.draw)
  }

  dispose(): void {
    cancelAnimationFrame(this.frame)
    this.resize.disconnect()
    this.canvas.removeEventListener('pointerdown', this.pointerDown)
    this.canvas.removeEventListener('pointermove', this.pointerMove)
    this.canvas.removeEventListener('pointerup', this.pointerUp)
    this.canvas.removeEventListener('pointerleave', this.pointerLeave)
  }

  setShape(shape: ConstellationShape): void {
    this.shape = shape
    this.retarget()
  }

  setWaiting(count: number): void {
    this.waiting = count
  }

  /** The first pages open in place; later ones fly in from the dark while kept ones glide on. */
  setStars(stars: readonly ConstellationStar[]): void {
    const first = !this.placed
    this.placed = true
    const before = new Map(this.stars.map((star) => [star.id, star]))
    // Kept stars keep their body (and screen spot), so a hover survives a re-render.
    this.stars = stars.map((star) => {
      const kept = before.get(star.id)
      if (kept) {
        return Object.assign(kept, star)
      }
      const to = starPosition(this.shape, star.band, star.id)
      return {
        ...star,
        p: first ? [...to] : scatter(seedOf(star.id)),
        to,
        tw: (seedOf(star.id) % 628) / 100
      }
    })
    if (this.hovered && !this.stars.includes(this.hovered)) {
      this.hovered = null
      this.onHover(null)
    }
    this.retargetStars()
  }

  private retarget(): void {
    const dust = dustPositions(this.shape)
    this.dust.forEach((body, i) => {
      body.to = dust[i]
    })
    this.retargetStars()
  }

  private retargetStars(): void {
    for (const star of this.stars) {
      star.to = starPosition(this.shape, star.band, star.id)
    }
    if (this.still) {
      for (const body of [...this.dust, ...this.stars]) {
        body.p = [...body.to]
      }
    }
  }

  private measure(): void {
    const dpr = Math.min(window.devicePixelRatio || 1, 2)
    this.width = this.canvas.clientWidth
    this.height = this.canvas.clientHeight
    this.canvas.width = Math.round(this.width * dpr)
    this.canvas.height = Math.round(this.height * dpr)
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  }

  private project([px, py, pz]: Vec3): { x: number; y: number; z: number; s: number } {
    const cy = Math.cos(this.yaw)
    const sy = Math.sin(this.yaw)
    const cp = Math.cos(this.pitch)
    const sp = Math.sin(this.pitch)
    const x = px * cy - pz * sy
    let z = px * sy + pz * cy
    const y = py * cp - z * sp
    z = py * sp + z * cp
    const s = 3.4 / (3.4 - z)
    const scale = Math.min(this.width, this.height) * 0.3
    return { x: this.width / 2 + x * s * scale, y: this.height / 2 - y * s * scale, z, s }
  }

  private sprite(color: string): HTMLCanvasElement {
    const cached = this.sprites.get(color)
    if (cached) {
      return cached
    }
    const sprite = document.createElement('canvas')
    sprite.width = sprite.height = 64
    const g = sprite.getContext('2d')
    if (g) {
      const glow = g.createRadialGradient(32, 32, 0, 32, 32, 32)
      glow.addColorStop(0, '#ffffff')
      glow.addColorStop(0.12, color)
      glow.addColorStop(0.4, `${color}55`)
      glow.addColorStop(1, `${color}00`)
      g.fillStyle = glow
      g.fillRect(0, 0, 64, 64)
    }
    this.sprites.set(color, sprite)
    return sprite
  }

  private readonly draw = (now: number): void => {
    const dt = Math.min(50, this.last ? now - this.last : 16)
    this.last = now
    if (this.spin && !this.drag) {
      this.yaw += dt * 0.00012
    }
    const ease = 1 - 0.0025 ** (dt / 1000)
    const time = now / 1000
    const ctx = this.ctx
    ctx.clearRect(0, 0, this.width, this.height)
    ctx.globalCompositeOperation = 'lighter'
    ctx.fillStyle = CONSTELLATION_DUST_COLOR
    for (const body of this.dust) {
      for (let k = 0; k < 3; k++) {
        body.p[k] += (body.to[k] - body.p[k]) * ease * (0.6 + 0.4 * Math.sin(body.tw))
      }
      const q = this.project(body.p)
      ctx.globalAlpha =
        (0.16 + 0.42 * Math.max(0, (q.z + 1.2) / 2.4)) *
        (0.8 + 0.2 * Math.sin(time * 1.3 + body.tw))
      const r = 0.8 * q.s
      ctx.fillRect(q.x - r, q.y - r, r * 2, r * 2)
    }
    for (const star of this.stars) {
      for (let k = 0; k < 3; k++) {
        star.p[k] += (star.to[k] - star.p[k]) * ease
      }
      star.screen = this.project(star.p)
    }
    const hovered = this.hovered
    if (hovered?.screen) {
      ctx.globalAlpha = 0.35
      ctx.strokeStyle = hovered.color
      ctx.lineWidth = 0.7
      ctx.beginPath()
      for (const star of this.stars) {
        if (star !== hovered && star.band === hovered.band && star.screen) {
          ctx.moveTo(hovered.screen.x, hovered.screen.y)
          ctx.lineTo(star.screen.x, star.screen.y)
        }
      }
      ctx.stroke()
    }
    for (const star of this.stars) {
      const q = star.screen ?? this.project(star.p)
      const size = (2.2 + 3.4 * star.freshness) * q.s * (star === hovered ? 2.4 : 1) * 4
      const dim = hovered && hovered.band !== star.band ? 0.35 : 1
      ctx.globalAlpha = Math.min(
        1,
        Math.max(0.25, (q.z + 1.3) / 2.6) * (0.8 + 0.2 * Math.sin(time * 2 + star.tw)) * dim
      )
      ctx.drawImage(this.sprite(star.color), q.x - size / 2, q.y - size / 2, size, size)
    }
    for (let k = 0; k < Math.min(this.waiting, 12); k++) {
      const a = time * 0.25 + (k * 2 * Math.PI) / Math.min(this.waiting, 12)
      const q = this.project([Math.cos(a) * 1.75, Math.sin(a * 1.3) * 0.25, Math.sin(a) * 1.75])
      const size = (10 + 3 * Math.sin(time * 3 + k)) * q.s
      ctx.globalAlpha = 0.9
      ctx.drawImage(
        this.sprite(CONSTELLATION_WAITING_COLOR),
        q.x - size / 2,
        q.y - size / 2,
        size,
        size
      )
    }
    ctx.globalAlpha = 1
    ctx.globalCompositeOperation = 'source-over'
    this.frame = requestAnimationFrame(this.draw)
  }

  private pick(x: number, y: number): void {
    let best: StarBody | null = null
    let distance = PICK_RADIUS ** 2
    for (const star of this.stars) {
      const q = star.screen
      if (!q || q.z < -1.2) {
        continue
      }
      const d = (q.x - x) ** 2 + (q.y - y) ** 2
      if (d < distance) {
        distance = d
        best = star
      }
    }
    if (best === this.hovered) {
      return
    }
    this.hovered = best
    this.onHover(best?.screen ? { id: best.id, x: best.screen.x, y: best.screen.y } : null)
  }

  private local(event: PointerEvent): { x: number; y: number } {
    const rect = this.canvas.getBoundingClientRect()
    return { x: event.clientX - rect.left, y: event.clientY - rect.top }
  }

  private readonly pointerDown = (event: PointerEvent): void => {
    this.drag = { x: event.clientX, y: event.clientY }
    this.canvas.setPointerCapture(event.pointerId)
  }

  private readonly pointerMove = (event: PointerEvent): void => {
    if (this.drag) {
      this.yaw += (event.clientX - this.drag.x) * 0.006
      this.pitch = Math.max(-1.2, Math.min(1.2, this.pitch + (event.clientY - this.drag.y) * 0.004))
      this.drag = { x: event.clientX, y: event.clientY }
      this.hovered = null
      this.onHover(null)
      return
    }
    const at = this.local(event)
    this.pick(at.x, at.y)
  }

  private readonly pointerUp = (event: PointerEvent): void => {
    this.drag = null
    if (event.pointerType !== 'mouse') {
      const at = this.local(event)
      this.pick(at.x, at.y)
    }
  }

  private readonly pointerLeave = (): void => {
    if (!this.drag) {
      this.hovered = null
      this.onHover(null)
    }
  }
}
