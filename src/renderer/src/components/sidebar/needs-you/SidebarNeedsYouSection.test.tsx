// @vitest-environment happy-dom

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { useAppStore } from '@/store'
import { makeWorktree } from '@/store/slices/worktrees/worktree.test-fixture'
import { makeTab } from '@/store/terminals/testing/terminal-tab.test-fixture'
import SidebarNeedsYouSection from './SidebarNeedsYouSection'

const activate = vi.hoisted(() => vi.fn())
vi.mock('@/lib/workspace/activation/worktree-activation', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  activateAndRevealWorkspace: activate
}))

const workspace = (name: string, lastActivityAt: number, isArchived = false) =>
  makeWorktree({
    id: `app::/${name}`,
    repoId: 'app',
    hostId: 'local',
    path: `/${name}`,
    displayName: name,
    lastActivityAt,
    isArchived
  })

const WORKSPACES = [
  workspace('older', 1),
  workspace('newer', 2),
  workspace('archived', 3, true),
  workspace('calm', 4)
]

function setTitles(titles: Record<string, string>): void {
  useAppStore.setState({
    repos: [{ id: 'app', path: '/app', displayName: 'App', badgeColor: '#000000', addedAt: 1 }],
    worktreesByRepo: { app: WORKSPACES },
    tabsByWorktree: Object.fromEntries(
      Object.entries(titles).map(([name, title]) => {
        const worktreeId = `app::/${name}`
        return [worktreeId, [makeTab({ id: name, worktreeId, title })]]
      })
    ),
    ptyIdsByTabId: Object.fromEntries(Object.keys(titles).map((name) => [name, [`pty:${name}`]]))
  })
}

function show(onOpen = vi.fn()): typeof onOpen {
  render(
    <TooltipProvider>
      <SidebarNeedsYouSection botsShown={false} onOpen={onOpen} />
    </TooltipProvider>
  )
  return onOpen
}

const PROJECT_LETTERS = 'AP'

const rowNames = (): string[] =>
  screen.queryAllByRole('listitem').map((row) => row.textContent.replace(PROJECT_LETTERS, ''))

afterEach(() => {
  cleanup()
  activate.mockReset()
  useAppStore.setState(useAppStore.getInitialState(), true)
})

describe('SidebarNeedsYouSection', () => {
  it('lists only waiting, unarchived workspaces, most recent first', () => {
    setTitles({
      older: 'codex permission',
      newer: 'codex permission',
      archived: 'codex permission',
      calm: 'bash'
    })
    show()
    expect(rowNames()).toEqual(['newer', 'older'])
    expect(screen.getByRole('region', { name: 'Needs you · 2' })).toBeTruthy()
  })

  it('goes away once nothing waits', () => {
    setTitles({ older: 'codex permission' })
    show()
    expect(rowNames()).toEqual(['older'])
    act(() => setTitles({ older: 'bash' }))
    expect(screen.queryByRole('region')).toBeNull()
  })

  it('opens the workspace on its host', () => {
    setTitles({ older: 'codex permission' })
    const onOpen = show()
    fireEvent.click(screen.getByRole('button', { name: /older/ }))
    expect(activate).toHaveBeenCalledWith('app::/older', { executionHostId: 'local' })
    expect(onOpen).toHaveBeenCalledOnce()
  })
})
