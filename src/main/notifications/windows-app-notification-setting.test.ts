import { beforeEach, expect, it, vi } from 'vitest'
import { windowsAllowsTopoToastSound } from './windows-app-notification-setting'

type Values = Record<string, { value: unknown }>
const TOPO = 'Notifications\\Settings\\com.brandonhsz.topo'

const { keys } = vi.hoisted(() => ({ keys: new Map<string, Values>() }))

vi.mock('electron', () => ({ app: { isPackaged: true } }))
vi.mock('../windows/windows-native-registry', () => ({
  loadWindowsNativeRegistry: () => ({
    HK: { CU: 0x80000001, LM: 0x80000002 },
    getRegistryKey: (_root: number, path: string) =>
      keys.get(path.replace('Software\\Microsoft\\Windows\\CurrentVersion\\', '')) ?? null
  })
}))

beforeEach(() => keys.clear())

it('allows the sound while the owner has changed no switch', () => {
  expect(windowsAllowsTopoToastSound()).toBe(true)
  keys.set(TOPO, { PeriodicNotificationCount: { value: 23 } })
  expect(windowsAllowsTopoToastSound()).toBe(true)
})

it.each<[string, string, Values]>([
  ['all notifications are off', 'PushNotifications', { ToastEnabled: { value: 0 } }],
  ["Topo's notifications are off", TOPO, { Enabled: { value: 0 } }],
  ["Topo's notification sound is off", TOPO, { SoundFile: { value: '' } }]
])('refuses the sound when %s', (_case, key, values) => {
  keys.set(key, values)
  expect(windowsAllowsTopoToastSound()).toBe(false)
})
