import { describe, expect, it } from 'vitest'
import {
  closedBotGroupThreadsStorageKey,
  isHostWorkspaceStorageKey,
  isPageStorageKey,
  isPageStorageKeyForRoute,
  pageReadsStorageKey,
  pageRouteWorkspace,
  pageStorageEntriesForInit,
  pageStorageKeysForRoute,
  PAGE_STORAGE_MAX_VALUE_CHARS
} from './page-storage-keys'

const HOST_ROUTE = '/h/host-1'
const SESSION_ROUTE = '/h/host-1/session/wt-1'

describe('the keys a page may read and write', () => {
  it('refuses the rest of the namespace', () => {
    // A broad topo: prefix would let pages rewrite native pairings and push registrations.
    for (const key of [
      'topo:remotePushHostRegistrations',
      'topo:pushServiceNotificationsEnabled',
      'topo:home-snapshot:v1',
      'topo:hosts'
    ]) {
      expect(isPageStorageKey(key), key).toBe(false)
    }
  })

  it('refuses a key that only starts like an allowlisted one', () => {
    expect(isPageStorageKey('topo:last-visited-worktree:other')).toBe(false)
    expect(isPageStorageKey('not-topo:pins:host-1')).toBe(false)
  })
})

describe('the workspace a route names', () => {
  it('reads the session route, decoded as the router decodes it', () => {
    expect(pageRouteWorkspace('/h/host-1/session/wt-1')).toEqual({
      hostId: 'host-1',
      worktreeId: 'wt-1'
    })
    expect(pageRouteWorkspace('/h/host%201/session/folder%3A%2Ftmp%2Fa')).toEqual({
      hostId: 'host 1',
      worktreeId: 'folder:/tmp/a'
    })
  })

  it('answers null for every other shape, so no other route is handed a workspace key', () => {
    for (const pathname of [
      '/h/host-1',
      '/h/host-1/tasks',
      '/h/host-1/files/wt-1',
      '/h/host-1/review/wt-1',
      '/h/host-1/files/preview/wt-1',
      '/h/host-1/session/',
      '/h//session/wt-1',
      'h/host-1/session/wt-1'
    ]) {
      expect(pageRouteWorkspace(pathname), pathname).toBeNull()
    }
  })

  it('answers null for a stray percent rather than throwing inside the init build', () => {
    expect(pageRouteWorkspace('/h/host-1/session/%zz')).toBeNull()
  })
})

describe('the allowlist narrowed to one session', () => {
  it("refuses another host's pinned list, which the shape check alone admits", () => {
    expect(isPageStorageKey('topo:pins:host-2')).toBe(true)
    expect(isPageStorageKeyForRoute('topo:pins:host-2', 'host-1', SESSION_ROUTE)).toBe(false)
  })

  it("refuses another workspace's chat tabs, which the shape check alone admits", () => {
    // Scope workspace keys so a page cannot rewrite its neighbor’s chat tabs.
    expect(isPageStorageKey('topo:nativeChatTabs:host-1:wt-2')).toBe(true)
    expect(
      isPageStorageKeyForRoute('topo:nativeChatTabs:host-1:wt-2', 'host-1', SESSION_ROUTE)
    ).toBe(false)
    expect(
      isPageStorageKeyForRoute('topo:nativeChatTabs:host-1:wt-1', 'host-1', SESSION_ROUTE)
    ).toBe(true)
  })

  it('refuses a workspace key on a route that names no workspace', () => {
    expect(isPageStorageKeyForRoute('topo:nativeChatTabs:host-1:wt-1', 'host-1', HOST_ROUTE)).toBe(
      false
    )
  })
})

describe('closed bot group thread preferences', () => {
  const route = '/h/host%201/group/group%3Aone'
  const key = closedBotGroupThreadsStorageKey('host 1', 'group:one')

  it('scopes standalone group routes to one host and group, while allowing host-area routes for that host only', () => {
    expect(pageStorageKeysForRoute('host 1', route)).toContain(key)
    expect(isPageStorageKeyForRoute(key, 'host 1', route)).toBe(true)
    expect(isPageStorageKeyForRoute(key, 'host 2', route)).toBe(false)
    expect(isPageStorageKeyForRoute(key, 'host 1', '/h/host%201/group/group%3Atwo')).toBe(false)
    expect(isPageStorageKeyForRoute(key, 'host 1', '/h/host%201/session/group%3Aone')).toBe(false)

    // In-document navigation from /h/[hostId] opens group rooms under the host-area WebView.
    expect(isHostWorkspaceStorageKey(key, 'host 1')).toBe(true)
    expect(isHostWorkspaceStorageKey(key, 'host 2')).toBe(false)
    expect(isPageStorageKeyForRoute(key, 'host 1', '/h/host%201', true)).toBe(true)
    expect(isPageStorageKeyForRoute(key, 'host 2', '/h/host%202', true)).toBe(false)
    expect(isPageStorageKeyForRoute(key, 'host 1', '/h/host%201', false)).toBe(false)
  })
})

describe('persisted browser view mode storage key', () => {
  it('allows session pages to read/write topo:browserViewModes only when negotiated', () => {
    expect(isPageStorageKey('topo:browserViewModes')).toBe(true)
    expect(isPageStorageKeyForRoute('topo:browserViewModes', 'host-1', SESSION_ROUTE)).toBe(true)
    expect(pageReadsStorageKey('topo:browserViewModes', null)).toBe(false)
    expect(pageReadsStorageKey('topo:browserViewModes', ['topo:browserViewModes'])).toBe(true)
  })
})

describe('what init may carry', () => {
  it('keeps an ordinary value and names the oversized value it drops', () => {
    const held = {
      'topo:terminalTextScale': '1',
      'topo:mobileStructuredSendOperations:v1': 'x'.repeat(PAGE_STORAGE_MAX_VALUE_CHARS + 1)
    }
    const { entries, dropped } = pageStorageEntriesForInit(held)
    expect(Object.keys(entries)).toEqual(['topo:terminalTextScale'])
    expect(dropped).toEqual(['topo:mobileStructuredSendOperations:v1'])
  })
})
