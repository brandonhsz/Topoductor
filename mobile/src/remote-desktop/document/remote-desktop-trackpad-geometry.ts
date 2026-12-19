export type Point = { x: number; y: number }

export function touchPoint(touch: Touch): Point {
  return { x: touch.clientX, y: touch.clientY }
}

export function distance(a: Point, b: Point): number {
  return Math.hypot(a.x - b.x, a.y - b.y)
}

export function center(a: Point, b: Point): Point {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

/**
 * Translation that keeps `point` (pixels into the zoomed canvas) centred in `view`, without pulling
 * the desktop's edge inside it; a canvas narrower than the view is centred instead.
 */
export function viewOffset(view: number, size: number, base: number, point: number): number {
  if (size <= view) {
    return (view - size) / 2 - base
  }
  return clamp(view / 2 - base - point, view - size - base, -base)
}
