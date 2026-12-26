import { expect, it, vi } from 'vitest'

const stored = new Map<string, string>()
vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: async (key: string) => stored.get(key) ?? null,
    setItem: async (key: string, value: string) => void stored.set(key, value)
  }
}))
vi.mock('react-native', () => ({ Platform: { OS: 'ios' } }))

import { loadAgentListView, saveAgentListView } from '../agents/agent-list-preferences'
import {
  loadNotificationDeliveryPreferences,
  saveNotificationDeliveryPreferences
} from '../notifications/delivery-policy/notification-delivery-preferences'
import { loadKeptRetiredAppAt, saveKeptRetiredAppAt } from './app-update-preferences'
import {
  loadHostDockWidth,
  loadHostSidebarWidth,
  loadPinnedIds,
  saveHostDockWidth,
  saveHostSidebarWidth,
  savePinnedIds
} from './preferences'

async function expectRoundTrip<T>(
  key: string,
  raw: string,
  value: T,
  load: () => Promise<T>,
  save: (next: T) => Promise<void>
): Promise<void> {
  stored.clear()
  stored.set(key, raw)
  expect(await load()).toEqual(value)
  stored.clear()
  await save(value)
  expect([...stored]).toEqual([[key, raw]])
}

// The bytes shipped builds wrote; an update must read them and keep writing the same.
it('reads and rewrites the bytes older builds saved', async () => {
  await expectRoundTrip(
    'topo:hostSidebarWidth',
    '412',
    412,
    loadHostSidebarWidth,
    saveHostSidebarWidth
  )
  await expectRoundTrip('topo:hostDockWidth', '300', 300, loadHostDockWidth, saveHostDockWidth)
  await expectRoundTrip(
    'topo:pins:host-a',
    '["repo::/w/a","b"]',
    new Set(['repo::/w/a', 'b']),
    () => loadPinnedIds('host-a'),
    (ids) => savePinnedIds('host-a', ids)
  )
  await expectRoundTrip(
    'topo:appUpdate:keptRetiredAppAt',
    '1766534400000',
    1766534400000,
    loadKeptRetiredAppAt,
    saveKeptRetiredAppAt
  )
  await expectRoundTrip(
    'topo:agentListView',
    '{"groupBy":"desktop","showWorkers":true,"unreadOnly":true}',
    { groupBy: 'desktop', showWorkers: true, unreadOnly: true },
    loadAgentListView,
    saveAgentListView
  )
  await expectRoundTrip(
    'topo:notificationDeliveryPreferences',
    '{"onlyWhenDesktopAway":false,"onlyWhenAgentNeedsInput":true,"sound":false,"suppressWhileViewing":false}',
    {
      onlyWhenDesktopAway: false,
      onlyWhenAgentNeedsInput: true,
      sound: false,
      suppressWhileViewing: false
    },
    loadNotificationDeliveryPreferences,
    saveNotificationDeliveryPreferences
  )
})
