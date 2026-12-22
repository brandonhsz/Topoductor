import { describe, expect, it } from 'vitest'
import type { HostSectionRow } from '../hosts/host-section-rows'
import { foldInactiveWorkspaces, isWorktreeUntouchedForADay } from './inactive-workspace-fold'

const header = (key: string): HostSectionRow =>
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the fold reads only type and key.
  ({ type: 'header', key, label: key, count: 0, icon: { kind: 'project' } }) as HostSectionRow
const item = (id: string, depth = 0): HostSectionRow => {
  const row = {
    type: 'item',
    rowKey: id,
    depth,
    groupDepth: 0,
    worktree: { id, hostId: 'local' }
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the fold reads only the fields set here.
  return row as unknown as HostSectionRow
}
const identity = (id: string): string =>
  // The fold keys rows the way the lists do.
  `local|${id}`
const names = (rows: HostSectionRow[]): string[] =>
  rows.map((row) =>
    row.type === 'item'
      ? row.rowKey
      : row.type === 'inactive-workspaces'
        ? `${row.collapsed ? '>' : 'v'}${row.count}`
        : row.key
  )

function fold(rows: HostSectionRow[], inactive: string[], opened: string[] = []) {
  return foldInactiveWorkspaces({
    rows,
    inactiveIdentities: new Set(inactive.map(identity)),
    collapsedGroups: new Set(opened)
  })
}

describe('foldInactiveWorkspaces', () => {
  const rows = [
    header('repo:a'),
    item('old1'),
    item('busy'),
    item('old2'),
    header('repo:b'),
    item('old3')
  ]

  it("folds each project's inactive workspaces under one line, and leaves a lone one listed", () => {
    expect(names(fold(rows, ['old1', 'old2', 'old3']))).toEqual([
      'repo:a',
      'busy',
      '>2',
      'repo:b',
      'old3'
    ])
  })

  it('lists them below the line once opened', () => {
    expect(names(fold(rows, ['old1', 'old2'], ['inactive-opened:repo:a']))).toEqual([
      'repo:a',
      'busy',
      'v2',
      'old1',
      'old2',
      'repo:b',
      'old3'
    ])
  })

  it('keeps a parent whose child is active', () => {
    const family = [header('repo:a'), item('p'), item('child', 1), item('old1'), item('old2')]
    expect(names(fold(family, ['p', 'old1', 'old2']))).toEqual(['repo:a', 'p', 'child', '>2'])
  })

  it('leaves pinned and status sections alone', () => {
    const pinned = [header('pinned'), item('old1'), item('old2')]
    expect(fold(pinned, ['old1', 'old2'])).toBe(pinned)
  })
})

it('needs a day without activity, and never folds pinned, unread or new workspaces', () => {
  const day = 24 * 60 * 60 * 1000
  const now = 10 * day
  const quiet = { isPinned: false, isUnread: false, lastActivityAt: now - 2 * day }
  expect(isWorktreeUntouchedForADay(quiet, now)).toBe(true)
  expect(isWorktreeUntouchedForADay({ ...quiet, lastActivityAt: now - day / 2 }, now)).toBe(false)
  expect(isWorktreeUntouchedForADay({ ...quiet, isPinned: true }, now)).toBe(false)
  expect(isWorktreeUntouchedForADay({ ...quiet, isUnread: true }, now)).toBe(false)
  expect(isWorktreeUntouchedForADay({ ...quiet, createdAt: now }, now)).toBe(false)
})
