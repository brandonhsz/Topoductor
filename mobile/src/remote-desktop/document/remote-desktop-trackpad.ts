import type RFB from '@novnc/novnc'
import type { RemoteDesktopPointerMode } from '../remote-desktop-webview-protocol'
import {
  center,
  clamp,
  distance,
  rescale,
  touchPoint,
  viewOffset,
  type Point
} from './remote-desktop-trackpad-geometry'

// Trackpad mode: one finger glides the pointer, taps click, two fingers scroll or pinch-zoom (CSS, following the pointer).

const TAP_MAX_MS = 280
const TAP_SLOP_PX = 8
// A second touch this soon after a tap turns into a double click or a drag.
const DOUBLE_TAP_MS = 260
const POINTER_GAIN = 1.6
const SCROLL_STEP_PX = 28
const PINCH_START_PX = 18
const MAX_ZOOM = 5
const BUTTON_LEFT = 0x1
const BUTTON_RIGHT = 0x4
const WHEEL_UP = 0x8
const WHEEL_DOWN = 0x10

type Gesture =
  | {
      kind: 'one'
      start: Point
      last: Point
      startedAt: number
      moved: boolean
      afterTap: boolean
      dragging: boolean
    }
  | {
      kind: 'two'
      startedAt: number
      startDistance: number
      startZoom: number
      lastCenter: Point
      scrollCarry: number
      mode: 'pending' | 'scroll' | 'pinch'
    }

export function createTrackpad(
  screen: HTMLElement,
  currentRfb: () => RFB | null,
  onZoom: (zoom: number) => void
) {
  let mode: RemoteDesktopPointerMode = 'touch'
  let zoom = 1
  let cursor: Point | null = null
  let gesture: Gesture | null = null
  let pendingClick: ReturnType<typeof setTimeout> | null = null
  let lastTapAt = 0
  let framebuffer: { width: number; height: number } | null = null

  const marker = document.createElement('div')
  marker.style.cssText =
    'position:absolute;width:14px;height:14px;margin:-7px 0 0 -7px;border-radius:50%;' +
    'border:2px solid #fff;box-shadow:0 0 0 1px rgba(0,0,0,.6);pointer-events:none;display:none;z-index:2'
  screen.appendChild(marker)

  const canvas = (): HTMLCanvasElement | null => screen.querySelector('canvas')

  // Canvas box before our transform: offset* and client* ignore CSS transforms.
  function geometry() {
    const target = canvas()
    if (!target || target.width === 0 || target.clientWidth === 0) {
      return null
    }
    let left = 0
    let top = 0
    for (let node: HTMLElement | null = target; node && node !== screen;) {
      left += node.offsetLeft
      top += node.offsetTop
      const parent: Element | null = node.offsetParent
      node = parent instanceof HTMLElement ? parent : null
    }
    return {
      target,
      left,
      top,
      scale: target.clientWidth / target.width,
      fbWidth: target.width,
      fbHeight: target.height
    }
  }

  function render(): void {
    const box = geometry()
    if (!box) {
      return
    }
    if (mode !== 'trackpad') {
      box.target.style.transform = ''
      marker.style.display = 'none'
      return
    }
    // A resized framebuffer (monitor switch, new resolution) keeps the pointer at the same spot.
    const size = { width: box.fbWidth, height: box.fbHeight }
    cursor = cursor && framebuffer ? rescale(cursor, framebuffer, size) : cursor
    framebuffer = size
    cursor ??= { x: box.fbWidth / 2, y: box.fbHeight / 2 }
    cursor = {
      x: clamp(cursor.x, 0, box.fbWidth - 1),
      y: clamp(cursor.y, 0, box.fbHeight - 1)
    }
    const viewWidth = screen.clientWidth
    const viewHeight = screen.clientHeight
    const width = box.target.clientWidth * zoom
    const height = box.target.clientHeight * zoom
    const tx = viewOffset(viewWidth, width, box.left, cursor.x * box.scale * zoom)
    const ty = viewOffset(viewHeight, height, box.top, cursor.y * box.scale * zoom)
    box.target.style.transformOrigin = '0 0'
    box.target.style.transform = `translate(${tx}px, ${ty}px) scale(${zoom})`
    marker.style.display = 'block'
    marker.style.left = `${box.left + tx + cursor.x * box.scale * zoom}px`
    marker.style.top = `${box.top + ty + cursor.y * box.scale * zoom}px`
  }

  function send(mask: number): void {
    const box = geometry()
    if (cursor && box) {
      // noVNC maps from its scaled canvas back to the framebuffer, so hand it canvas pixels.
      currentRfb()?._sendMouse(cursor.x * box.scale, cursor.y * box.scale, mask)
    }
  }

  function click(button: number, times = 1): void {
    for (let i = 0; i < times; i += 1) {
      send(button)
      send(0)
    }
  }

  function moveBy(dx: number, dy: number, mask: number): void {
    const box = geometry()
    if (!box || !cursor) {
      return
    }
    const gain = POINTER_GAIN / (box.scale * zoom)
    cursor = { x: cursor.x + dx * gain, y: cursor.y + dy * gain }
    render()
    send(mask)
  }

  function cancelPendingClick(): void {
    if (pendingClick) {
      clearTimeout(pendingClick)
      pendingClick = null
    }
  }

  function onStart(event: TouchEvent): void {
    if (mode !== 'trackpad') {
      return
    }
    event.preventDefault()
    event.stopPropagation()
    const touches = event.touches
    if (touches.length === 1) {
      const point = touchPoint(touches[0]!)
      const afterTap = pendingClick !== null || Date.now() - lastTapAt < DOUBLE_TAP_MS
      cancelPendingClick()
      gesture = {
        kind: 'one',
        start: point,
        last: point,
        startedAt: Date.now(),
        moved: false,
        afterTap,
        dragging: false
      }
      return
    }
    if (touches.length === 2) {
      if (gesture?.kind === 'one' && gesture.dragging) {
        send(0)
      }
      const a = touchPoint(touches[0]!)
      const b = touchPoint(touches[1]!)
      gesture = {
        kind: 'two',
        startedAt: Date.now(),
        startDistance: distance(a, b),
        startZoom: zoom,
        lastCenter: center(a, b),
        scrollCarry: 0,
        mode: 'pending'
      }
    }
  }

  function onMove(event: TouchEvent): void {
    if (mode !== 'trackpad' || !gesture) {
      return
    }
    event.preventDefault()
    event.stopPropagation()
    const touches = event.touches
    if (gesture.kind === 'one' && touches.length === 1) {
      const point = touchPoint(touches[0]!)
      if (!gesture.moved && distance(point, gesture.start) < TAP_SLOP_PX) {
        return
      }
      if (!gesture.moved) {
        gesture.moved = true
        // Tap, then touch and slide: drag with the left button held, like a laptop trackpad.
        if (gesture.afterTap) {
          gesture.dragging = true
          send(BUTTON_LEFT)
        }
      }
      moveBy(point.x - gesture.last.x, point.y - gesture.last.y, gesture.dragging ? BUTTON_LEFT : 0)
      gesture.last = point
      return
    }
    if (gesture.kind === 'two' && touches.length === 2) {
      const a = touchPoint(touches[0]!)
      const b = touchPoint(touches[1]!)
      const spread = distance(a, b)
      const mid = center(a, b)
      if (gesture.mode === 'pending') {
        if (Math.abs(spread - gesture.startDistance) > PINCH_START_PX) {
          gesture.mode = 'pinch'
        } else if (distance(mid, gesture.lastCenter) > TAP_SLOP_PX) {
          gesture.mode = 'scroll'
        }
      }
      if (gesture.mode === 'pinch') {
        zoom = clamp((gesture.startZoom * spread) / Math.max(1, gesture.startDistance), 1, MAX_ZOOM)
        onZoom(zoom)
        render()
      } else if (gesture.mode === 'scroll') {
        gesture.scrollCarry += mid.y - gesture.lastCenter.y
        gesture.lastCenter = mid
        // Content follows the fingers: sliding down scrolls up.
        while (Math.abs(gesture.scrollCarry) >= SCROLL_STEP_PX) {
          const up = gesture.scrollCarry > 0
          click(up ? WHEEL_UP : WHEEL_DOWN)
          gesture.scrollCarry += up ? -SCROLL_STEP_PX : SCROLL_STEP_PX
        }
      }
    }
  }

  function onEnd(event: TouchEvent): void {
    if (mode !== 'trackpad' || !gesture) {
      return
    }
    event.preventDefault()
    event.stopPropagation()
    const ended = gesture
    if (event.touches.length > 0 && ended.kind === 'two') {
      return
    }
    gesture = null
    const quick = Date.now() - ended.startedAt < TAP_MAX_MS
    if (ended.kind === 'two') {
      if (ended.mode === 'pending' && quick) {
        click(BUTTON_RIGHT)
      }
      return
    }
    if (ended.dragging) {
      send(0)
      return
    }
    if (ended.moved || !quick) {
      return
    }
    if (ended.afterTap) {
      // The first tap's click was held back; this pair is a double click.
      click(BUTTON_LEFT, 2)
      lastTapAt = 0
      return
    }
    lastTapAt = Date.now()
    pendingClick = setTimeout(() => {
      pendingClick = null
      click(BUTTON_LEFT)
    }, DOUBLE_TAP_MS)
  }

  const options = { capture: true, passive: false } as const
  screen.addEventListener('touchstart', onStart, options)
  screen.addEventListener('touchmove', onMove, options)
  screen.addEventListener('touchend', onEnd, options)
  screen.addEventListener('touchcancel', onEnd, options)
  // noVNC rescales on the same event; measure after it.
  window.addEventListener('resize', () => requestAnimationFrame(render))
  // noVNC has no resize event; a monitor switch shows up as new canvas dimensions.
  new MutationObserver(() => requestAnimationFrame(render)).observe(screen, {
    subtree: true,
    childList: true,
    attributeFilter: ['width', 'height']
  })

  return {
    setMode(next: RemoteDesktopPointerMode): void {
      mode = next
      gesture = null
      cancelPendingClick()
      if (next === 'touch') {
        zoom = 1
        onZoom(zoom)
      }
      render()
    },
    /** A new session starts unzoomed with the pointer centred. */
    reset(): void {
      zoom = 1
      cursor = null
      framebuffer = null
      gesture = null
      cancelPendingClick()
      render()
    }
  }
}
