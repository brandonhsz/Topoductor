import { EventEmitter } from 'node:events'
import { afterEach, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => {
  const shown: { options: Electron.NotificationConstructorOptions; emitter: EventEmitter }[] = []
  return { shown, emit: vi.fn() }
})
vi.mock('electron', () => ({
  nativeImage: {},
  Notification: class extends EventEmitter {
    static isSupported = () => true
    constructor(options: Electron.NotificationConstructorOptions) {
      super()
      mocks.shown.push({ options, emitter: this })
    }
  }
}))
vi.mock('../../../window/activation/foreground-activation-policy', () => ({
  isBackgroundLaunch: () => false
}))
vi.mock('../../../notifications/desktop-notification', () => ({
  closeDesktopNotification: vi.fn(),
  showDesktopNotification: vi.fn()
}))
vi.mock('../api-runtime/browser-extension-api-host', () => ({
  emitBrowserExtensionEvent: mocks.emit
}))
vi.mock('../permissions/browser-extension-user-gesture', () => ({
  noteBrowserExtensionUserGesture: vi.fn()
}))
vi.mock('../profile-sessions/browser-extension-idle-kept-state', () => ({
  noteBrowserExtensionNeedsCleanStart: vi.fn()
}))

import {
  getBrowserExtensionNamespace,
  type BrowserExtensionCaller
} from '../api-runtime/browser-extension-namespace-registry'
import { registerNotificationsNamespace } from './notifications'

function showWithButtons(platform: NodeJS.Platform): (typeof mocks.shown)[number] | undefined {
  vi.spyOn(process, 'platform', 'get').mockReturnValue(platform)
  registerNotificationsNamespace()
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: create reads only the session's extension events and the extension id.
  const caller = {
    session: { extensions: new EventEmitter() },
    extension: { id: 'a'.repeat(32), path: '/extension' },
    browserProfileId: 'default'
  } as unknown as BrowserExtensionCaller
  getBrowserExtensionNamespace('notifications')?.methods.create?.invoke(caller, [
    'reminder',
    {
      type: 'basic',
      title: 'Title',
      message: 'Message',
      buttons: [{ title: 'Snooze' }, { title: 'Done' }, { title: 'Ignored' }]
    }
  ])
  return mocks.shown.at(-1)
}

afterEach(() => {
  vi.restoreAllMocks()
  mocks.shown.length = 0
  mocks.emit.mockClear()
})

it.each(['darwin', 'win32'] as const)('shows the first two buttons on %s', (platform) => {
  const shown = showWithButtons(platform)
  expect(shown?.options.actions).toEqual([
    { type: 'button', text: 'Snooze' },
    { type: 'button', text: 'Done' }
  ])

  shown?.emitter.emit('action', { actionIndex: 1 })
  expect(mocks.emit).toHaveBeenCalledWith(
    expect.objectContaining({ extensionId: 'a'.repeat(32) }),
    'notifications',
    'onButtonClicked',
    ['reminder', 1]
  )
})

it('reports one press once although Electron repeats it on Windows', () => {
  const shown = showWithButtons('win32')
  shown?.emitter.emit('action', { actionIndex: 0 })
  shown?.emitter.emit('action', { actionIndex: 0 })
  expect(mocks.emit).toHaveBeenCalledTimes(1)
})

it('leaves the buttons out on Linux', () => {
  expect(showWithButtons('linux')?.options).not.toHaveProperty('actions')
})
