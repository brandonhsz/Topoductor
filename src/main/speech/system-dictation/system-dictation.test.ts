import { EventEmitter } from 'node:events'
import type { WebContents } from 'electron'
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import type { SystemDictationOverlayState } from '#shared/speech/dictation/system-dictation-types'
import type { DictationShortcutMode } from '#shared/speech/dictation/dictation-shortcut-mode'
import { SystemDictation } from './system-dictation'

type Fakes = {
  topo: unknown
  sent: unknown[][]
  shown: SystemDictationOverlayState | null
  visible: boolean
  shortcutDown: boolean | null
  openTypist: Mock
}
const fakes = vi.hoisted<Fakes>(() => ({
  topo: null,
  sent: [],
  shown: null,
  visible: false,
  shortcutDown: false,
  openTypist: vi.fn()
}))

vi.mock('electron', () => ({
  globalShortcut: { register: () => true, unregister: () => undefined },
  Notification: { isSupported: () => false }
}))
vi.mock('#shared/app-lifecycle/launch/linux-wayland-session', () => ({
  isLinuxWaylandSession: () => false
}))
vi.mock('../../i18n/main-i18n', () => ({ translateMain: (_key: string, text: string) => text }))
vi.mock('../../window/app-window-registry', () => ({
  mainWindowWebContents: () => fakes.topo
}))
vi.mock('./dictation-pill-menu', () => ({ popUpDictationPillMenu: vi.fn() }))
vi.mock('../../window/app-window-routing', () => ({
  sendToSenderWindow: (_topo: unknown, ...message: unknown[]) => fakes.sent.push(message)
}))
vi.mock('../../window/dictation-overlay/dictation-overlay-window', () => ({
  DictationOverlayWindow: class {
    show(state: SystemDictationOverlayState, visible: boolean) {
      fakes.shown = state
      fakes.visible = visible
    }
    close() {
      fakes.shown = null
    }
  }
}))
vi.mock('./portal-consent-token', () => ({
  readPortalConsentToken: () => Promise.resolve(null),
  savePortalConsentToken: () => Promise.resolve()
}))
vi.mock('./focused-app-typist', () => ({ openFocusedAppTypist: fakes.openTypist }))

function openTopo(): WebContents {
  const topo = Object.assign(new EventEmitter(), { isDestroyed: () => false })
  fakes.topo = topo
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: SystemDictation reads only events and isDestroyed.
  return topo as unknown as WebContents
}

const actions = (): unknown[] =>
  fakes.sent.filter(([channel]) => channel === 'systemDictation:action').map(([, action]) => action)

let topo: WebContents
let dictation: SystemDictation
let mode: DictationShortcutMode
const remember = vi.fn()
let pillOnlyWhileDictating: boolean

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
  fakes.sent = []
  fakes.shown = null
  fakes.shortcutDown = false
  remember.mockClear()
  fakes.openTypist.mockResolvedValue({
    app: { name: 'WhatsApp', title: '' },
    restoreToken: null,
    typist: {
      type: () => Promise.resolve(null),
      shortcutHeld: () => Promise.resolve(fakes.shortcutDown),
      close: () => undefined
    }
  })
  topo = openTopo()
  mode = 'auto'
  pillOnlyWhileDictating = false
  dictation = new SystemDictation({
    readAnchor: () => null,
    saveAnchor: () => undefined,
    remember,
    shortcutMode: () => mode,
    pillOnlyWhileDictating: () => pillOnlyWhileDictating
  })
  dictation.setEnabled(true)
  dictation.attach(topo)
})
afterEach(() => {
  dictation.setEnabled(false)
  vi.useRealTimers()
})

async function holdShortcut(ms: number): Promise<void> {
  fakes.shortcutDown = true
  const pressed = dictation.press()
  await vi.waitFor(() =>
    expect(fakes.sent).toEqual([['systemDictation:start', { name: 'WhatsApp', title: '' }]])
  )
  vi.setSystemTime(Date.now() + ms)
  fakes.shortcutDown = false
  await pressed
}

describe('SystemDictation', () => {
  it('keeps the pill up while a Topo window lives and the setting is on', () => {
    expect(fakes.shown?.phase).toBe('idle')
    topo.emit('destroyed')
    expect(fakes.shown).toBeNull()
    dictation.attach(openTopo())
    expect(fakes.shown?.phase).toBe('idle')
    dictation.setEnabled(false)
    expect(fakes.shown).toBeNull()
  })

  it('looks like it is recording as soon as the shortcut is pressed', async () => {
    const pressed = dictation.press()
    expect(fakes.shown?.phase).toBe('recording')
    await pressed
    dictation.present(topo, null)
    expect(fakes.shown?.phase).toBe('idle')
  })

  it('goes back to idle when the focused app cannot be written to', async () => {
    fakes.openTypist.mockResolvedValue({ refusal: 'elevated' })
    await dictation.press()
    expect(fakes.sent).toEqual([['systemDictation:refused', 'elevated']])
    expect(fakes.shown?.phase).toBe('idle')
  })

  it('keeps recording after a tap, until the next one', async () => {
    await dictation.press()
    expect(actions()).toEqual([])
    await dictation.press()
    expect(actions()).toEqual(['finish'])
  })

  it('finishes when a held shortcut is let go, ignoring its repeats', async () => {
    fakes.shortcutDown = true
    const pressed = dictation.press()
    await vi.waitFor(() =>
      expect(fakes.sent).toEqual([['systemDictation:start', { name: 'WhatsApp', title: '' }]])
    )
    vi.setSystemTime(Date.now() + 900)
    await dictation.press()
    expect(actions()).toEqual([])
    fakes.shortcutDown = false
    await pressed
    expect(actions()).toEqual(['finish'])
  })

  it('in Toggle mode ignores how long the shortcut was held', async () => {
    mode = 'toggle'
    await holdShortcut(900)
    expect(actions()).toEqual([])
  })

  it('in Hold mode drops a tap, but falls back to tapping where releases are hidden', async () => {
    mode = 'hold'
    await holdShortcut(100)
    expect(actions()).toEqual(['cancel'])
    dictation.present(topo, null)
    fakes.sent = []
    fakes.shortcutDown = null
    await dictation.press()
    expect(actions()).toEqual([])
  })

  it('remembers what it wrote and where', async () => {
    await dictation.press()
    await dictation.type(topo, ' hola ')
    expect(remember.mock.calls).toEqual([['hola', 'WhatsApp']])
  })

  it('can keep the pill away until dictation starts', async () => {
    pillOnlyWhileDictating = true
    dictation.draw()
    expect(fakes.visible).toBe(false)
    await dictation.press()
    expect(fakes.visible).toBe(true)
    dictation.present(topo, null)
    expect(fakes.visible).toBe(false)
  })
})
