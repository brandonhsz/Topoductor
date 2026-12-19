import type { RemoteDesktopFit } from '../remote-desktop-webview-protocol'

// Waits for a pinch or rotation to settle so the host re-scales once, not every frame.
const SETTLE_MS = 350
const STEP = 64
const MIN_SIDE = 160
const MAX_SIDE = 16384

function side(pixels: number): number {
  return Math.min(MAX_SIDE, Math.max(MIN_SIDE, Math.ceil(pixels / STEP) * STEP))
}

/** Asks the host for frames as large as the phone shows them: screen device pixels times the pinch zoom. */
export function createFitReporter(screen: HTMLElement, report: (fit: RemoteDesktopFit) => void) {
  let zoom = 1
  let last = ''
  let timer: ReturnType<typeof setTimeout> | null = null

  function send(): void {
    timer = null
    if (screen.clientWidth === 0 || screen.clientHeight === 0) {
      return
    }
    const ratio = window.devicePixelRatio || 1
    const fit = {
      width: side(screen.clientWidth * ratio * zoom),
      height: side(screen.clientHeight * ratio * zoom)
    }
    const key = `${fit.width}x${fit.height}`
    if (key !== last) {
      last = key
      report(fit)
    }
  }

  function schedule(): void {
    if (timer) {
      clearTimeout(timer)
    }
    timer = setTimeout(send, SETTLE_MS)
  }

  window.addEventListener('resize', schedule)
  return {
    setZoom(next: number): void {
      zoom = next
      schedule()
    },
    /** A new session's agent starts at full size, so report again even if nothing changed. */
    restart(): void {
      zoom = 1
      last = ''
      schedule()
    }
  }
}
