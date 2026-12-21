// @vitest-environment happy-dom

import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store'
import { getDefaultSettings } from '../../../../shared/topo-profiles/constants'
import { selectTopoShellTopBarShown } from './topo-shell-layout'
import { TopoSidebarPrimaryNav } from './TopoSidebarPrimaryNav'

vi.mock('@/components/activity/inbox/use-activity-inbox-dot', () => ({
  useActivityInboxAttention: () => ({ agents: false, bots: false, unreadMarkBotKeys: null })
}))

afterEach(() => {
  cleanup()
  useAppStore.setState(useAppStore.getInitialState(), true)
})

function seed(appRail: boolean): void {
  useAppStore.setState({
    settings: { ...getDefaultSettings('/home/test'), experimentalAppRail: appRail },
    activeView: 'terminal',
    sidebarBody: 'workspaces',
    sidebarOpen: true
  })
}

describe('selectTopoShellTopBarShown', () => {
  it('is the main window with the rail off', () => {
    seed(false)
    expect(selectTopoShellTopBarShown(useAppStore.getState())).toBe(true)
  })

  it('leaves the rail layout alone', () => {
    seed(true)
    expect(selectTopoShellTopBarShown(useAppStore.getState())).toBe(false)
  })

  it('waits for settings so rail users never see the bar flash', () => {
    expect(selectTopoShellTopBarShown({ settings: null })).toBe(false)
  })
})

describe('TopoSidebarPrimaryNav', () => {
  it('switches the list to Activity and back without collapsing it', () => {
    seed(false)
    render(<TopoSidebarPrimaryNav />)
    const workspaces = screen.getByRole('button', { name: 'Workspaces' })
    expect(workspaces.getAttribute('aria-current')).toBe('page')

    fireEvent.click(screen.getByRole('button', { name: 'Activity' }))
    expect(useAppStore.getState().sidebarBody).toBe('agents')
    expect(screen.getByRole('button', { name: 'Activity' }).getAttribute('aria-current')).toBe(
      'page'
    )

    fireEvent.click(workspaces)
    expect(useAppStore.getState().sidebarBody).toBe('workspaces')
    // Re-clicking the current row keeps the list open, unlike the rail's toggle.
    fireEvent.click(workspaces)
    expect(useAppStore.getState().sidebarOpen).toBe(true)
  })

  it('leaves a page for the workspace list', () => {
    seed(false)
    useAppStore.getState().openAutomationsPage()
    expect(useAppStore.getState().activeView).toBe('automations')
    render(<TopoSidebarPrimaryNav />)
    fireEvent.click(screen.getByRole('button', { name: 'Workspaces' }))
    expect(useAppStore.getState().activeView).toBe('terminal')
  })
})
