import { EventEmitter } from 'node:events'
import { beforeEach, expect, it, vi } from 'vitest'

const registry = vi.hoisted(() => {
  const windows: { trust: string; window: unknown }[] = []
  const listeners: ((event: { type: string; entry: unknown }) => void)[] = []
  return { windows, listeners }
})

vi.mock('electron', () => ({
  nativeImage: { createFromBitmap: (pixels: Buffer) => ({ pixels }) }
}))
vi.mock('../window/app-window-registry', () => ({
  fullAppWindows: () => registry.windows,
  onAppWindowsChanged: (listener: (typeof registry.listeners)[number]) =>
    registry.listeners.push(listener)
}))

class FakeWindow extends EventEmitter {
  overlay: string | null = null
  isDestroyed = () => false
  setOverlayIcon = (image: unknown, description: string) => {
    this.overlay = image ? description : null
  }
}

beforeEach(() => {
  registry.windows = []
  registry.listeners = []
  vi.resetModules()
})

it('keeps the count on every full window, including ones opened or re-shown later', async () => {
  const { setWindowsTaskbarBadgeCount } = await import('./windows-taskbar-badge')
  const first = new FakeWindow()
  registry.windows = [{ trust: 'full', window: first }]

  setWindowsTaskbarBadgeCount(3)
  expect(first.overlay).toBe('3')

  const second = new FakeWindow()
  registry.windows.push({ trust: 'full', window: second })
  registry.listeners.forEach((listener) =>
    listener({ type: 'registered', entry: registry.windows[1] })
  )
  expect(second.overlay).toBe('3')

  // Hiding to the tray destroys the taskbar button and its overlay.
  first.overlay = null
  first.emit('show')
  expect(first.overlay).toBe('3')

  setWindowsTaskbarBadgeCount(12)
  expect([first.overlay, second.overlay]).toEqual(['9+', '9+'])

  setWindowsTaskbarBadgeCount(0)
  expect([first.overlay, second.overlay]).toEqual([null, null])
})
