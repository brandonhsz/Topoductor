import { nativeImage, type BrowserWindow, type NativeImage } from 'electron'
import { fullAppWindows, onAppWindowsChanged } from '../window/app-window-registry'

// Windows scales the overlay down to 16-24 px, so draw it at 32.
const BADGE_SIZE = 32
const GLYPH_ROWS = 7
const GLYPH_COLUMNS = 5
const SAMPLES_PER_AXIS = 4
// BGRA of the light-theme --destructive token; the taskbar does not follow Topo's theme.
const BADGE_COLOR = [0x14, 0x00, 0xe4] as const

// Five-bit rows, top to bottom.
const GLYPHS: Record<string, readonly number[]> = {
  '1': [0x04, 0x0c, 0x04, 0x04, 0x04, 0x04, 0x0e],
  '2': [0x0e, 0x11, 0x01, 0x02, 0x04, 0x08, 0x1f],
  '3': [0x1f, 0x02, 0x04, 0x02, 0x01, 0x11, 0x0e],
  '4': [0x02, 0x06, 0x0a, 0x12, 0x1f, 0x02, 0x02],
  '5': [0x1f, 0x10, 0x1e, 0x01, 0x01, 0x11, 0x0e],
  '6': [0x06, 0x08, 0x10, 0x1e, 0x11, 0x11, 0x0e],
  '7': [0x1f, 0x01, 0x02, 0x04, 0x08, 0x08, 0x08],
  '8': [0x0e, 0x11, 0x11, 0x0e, 0x11, 0x11, 0x0e],
  '9': [0x0e, 0x11, 0x11, 0x0f, 0x01, 0x02, 0x0c],
  '+': [0x00, 0x04, 0x04, 0x1f, 0x04, 0x04, 0x00]
}

/** The overlay is too small for two digits, so it stops at 9+. */
export function windowsTaskbarBadgeLabel(count: number): string | null {
  return count <= 0 ? null : count > 9 ? '9+' : String(count)
}

function circleCoverage(x: number, y: number): number {
  const radius = BADGE_SIZE / 2
  let inside = 0
  for (let sample = 0; sample < SAMPLES_PER_AXIS ** 2; sample += 1) {
    const dx = x + ((sample % SAMPLES_PER_AXIS) + 0.5) / SAMPLES_PER_AXIS - radius
    const dy = y + (Math.floor(sample / SAMPLES_PER_AXIS) + 0.5) / SAMPLES_PER_AXIS - radius
    inside += dx * dx + dy * dy <= radius * radius ? 1 : 0
  }
  return inside / SAMPLES_PER_AXIS ** 2
}

/** Premultiplied BGRA pixels, as `nativeImage.createFromBitmap` expects. */
export function drawWindowsTaskbarBadge(label: string): Buffer {
  const scale = label.length === 1 ? 3 : 2
  const width = (label.length * (GLYPH_COLUMNS + 1) - 1) * scale
  const left = Math.floor((BADGE_SIZE - width) / 2)
  const top = Math.floor((BADGE_SIZE - GLYPH_ROWS * scale) / 2)
  const isInk = (x: number, y: number): boolean => {
    const column = Math.floor((x - left) / scale)
    const glyph = GLYPHS[label[Math.floor(column / (GLYPH_COLUMNS + 1))] ?? '']
    const bit = GLYPH_COLUMNS - 1 - (column % (GLYPH_COLUMNS + 1))
    const row = glyph?.[Math.floor((y - top) / scale)] ?? 0
    return column >= 0 && bit >= 0 && ((row >> bit) & 1) === 1
  }
  const pixels = Buffer.alloc(BADGE_SIZE * BADGE_SIZE * 4)
  for (let y = 0; y < BADGE_SIZE; y += 1) {
    for (let x = 0; x < BADGE_SIZE; x += 1) {
      const coverage = circleCoverage(x, y)
      const ink = isInk(x, y)
      const color = BADGE_COLOR.map((channel) => Math.round((ink ? 0xff : channel) * coverage))
      pixels.set([...color, Math.round(0xff * coverage)], (y * BADGE_SIZE + x) * 4)
    }
  }
  return pixels
}

let label: string | null = null
let image: NativeImage | null = null
let followsNewWindows = false

function applyToWindow(window: BrowserWindow): void {
  if (!window.isDestroyed()) {
    window.setOverlayIcon(image, label ?? '')
  }
}

function followNewWindows(): void {
  if (followsNewWindows) {
    return
  }
  followsNewWindows = true
  // Windows drops the overlay with the taskbar button, so repaint whenever a window comes back from the tray.
  const follow = (window: BrowserWindow): void => {
    window.on('show', () => applyToWindow(window))
    applyToWindow(window)
  }
  fullAppWindows().forEach((entry) => follow(entry.window))
  onAppWindowsChanged((event) => {
    if (event.type === 'registered' && event.entry.trust === 'full') {
      follow(event.entry.window)
    }
  })
}

export function setWindowsTaskbarBadgeCount(count: number): void {
  const next = windowsTaskbarBadgeLabel(count)
  if (next === label) {
    return
  }
  label = next
  image = next
    ? nativeImage.createFromBitmap(drawWindowsTaskbarBadge(next), {
        width: BADGE_SIZE,
        height: BADGE_SIZE
      })
    : null
  if (!followsNewWindows) {
    followNewWindows()
    return
  }
  fullAppWindows().forEach((entry) => applyToWindow(entry.window))
}
