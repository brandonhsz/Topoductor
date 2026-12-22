// @vitest-environment happy-dom

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { useAppStore } from '@/store'
import { getDefaultSettings } from '../../../../shared/topo-profiles/constants'
import { selectTopoShellTopBarShown } from './topo-shell-layout'
import { TooltipProvider } from '@/components/ui/tooltip'
import SidebarNav from '@/components/sidebar/chrome/SidebarNav'
import { TopoDestinationsMenu } from './TopoDestinationsMenu'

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

async function openMenu(): Promise<void> {
  render(
    <TooltipProvider>
      <TopoDestinationsMenu />
    </TooltipProvider>
  )
  fireEvent.keyDown(screen.getByRole('button', { name: 'App tools' }), { key: 'Enter' })
  await screen.findByRole('menu')
}

describe('TopoDestinationsMenu', () => {
  it('opens a page from the menu', async () => {
    seed(false)
    await openMenu()
    fireEvent.click(screen.getByRole('menuitem', { name: 'Automations' }))
    await waitFor(() => expect(useAppStore.getState().activeView).toBe('automations'))
  })

  it('lists the shown pages plus Workflows and Second Brain, and marks the current one', async () => {
    seed(false)
    useAppStore.setState((state) => ({
      activeView: 'harness',
      settings: state.settings && { ...state.settings, showAutomationsButton: false }
    }))
    await openMenu()
    expect(screen.queryByRole('menuitem', { name: 'Automations' })).toBeNull()
    expect(screen.getByRole('menuitem', { name: 'Second Brain' })).toBeTruthy()
    expect(screen.getByRole('menuitem', { name: 'Workflows' }).getAttribute('aria-current')).toBe(
      'page'
    )
  })
})

describe('SidebarNav on the Topo shell', () => {
  it('adds no page rows above the sections', () => {
    seed(false)
    render(<SidebarNav />)
    expect(screen.queryAllByRole('button')).toEqual([])
  })
})
