import { useRef } from 'react'
import { defineFixture } from '../../component-fixtures/component-fixture'
import { TitlebarLeftControls } from '@/app-shell/chrome/TitlebarLeftControls'
import type { AppChromeLayout } from '@/app-shell/chrome/use-app-chrome-layout'
import SidebarNav from '@/components/sidebar/chrome/SidebarNav'
import SidebarHeader from '@/components/sidebar/chrome/SidebarHeader'
import SidebarToolbar from '@/components/sidebar/chrome/SidebarToolbar'
import { SidebarContentViewport } from '@/components/sidebar/SidebarContentViewport'
import { ConfirmationDialogProvider } from '@/components/dismiss/confirmation/confirmation-dialog'
import { useAppStore } from '@/store'
import type { Repo } from '../../../../shared/repository/repo-types'
import { TopoShellTopBarRow } from './TopoShellTopBar'
import { TopoCommandPillView, type TopoCommandPillCrumb } from './TopoCommandPill'

const topoductor: Repo = {
  id: 'topoductor',
  path: '/Users/alice/Projects/Topoductor',
  displayName: 'Topoductor',
  badgeColor: '#f97316',
  repoIcon: { type: 'letters', text: 'T' },
  addedAt: 1
}

const WORKSPACE_CRUMB: TopoCommandPillCrumb = {
  repo: topoductor,
  workspaceName: 'Ui redesign desktop mobile'
}

const SHORTCUT = [{ keys: ['Ctrl', 'K'], doubleTap: false }]

function FixtureLeftControls({ listOpen }: { listOpen: boolean }): React.JSX.Element {
  const ref = useRef<HTMLDivElement | null>(null)
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: TitlebarLeftControls reads only these fields.
  const layout = {
    titlebarLeftControlsRef: ref,
    leftTitlebarChromeLayout: { shouldMount: true, isFloating: !listOpen },
    isFullScreen: false,
    showSidebar: true,
    showTitlebarAppName: true,
    activeView: 'terminal'
  } as unknown as AppChromeLayout
  return <TitlebarLeftControls layout={layout} />
}

function TopBar({
  crumb,
  listOpen = true
}: {
  crumb: TopoCommandPillCrumb | null
  listOpen?: boolean
}): React.JSX.Element {
  return (
    <TopoShellTopBarRow
      leftWidth={listOpen ? 284 : undefined}
      left={<FixtureLeftControls listOpen={listOpen} />}
      center={<TopoCommandPillView crumb={crumb} shortcuts={SHORTCUT} onOpen={() => {}} />}
    />
  )
}

function railOff(): void {
  useAppStore.setState((state) =>
    state.settings ? { settings: { ...state.settings, experimentalAppRail: false } } : {}
  )
}

/** The bar alone over a workspace: breadcrumb pill centered on the window. */
export const workspace = defineFixture({
  width: 1440,
  setup: railOff,
  render: () => (
    <div className="bg-shell-frame">
      <TopBar crumb={WORKSPACE_CRUMB} />
    </div>
  )
})

/** No workspace on screen: the pill is a neutral Search. */
export const noWorkspace = defineFixture({
  width: 1440,
  setup: railOff,
  render: () => (
    <div className="bg-shell-frame">
      <TopBar crumb={null} />
    </div>
  )
})

/** A narrow window with the list closed: the pill shrinks and truncates before crowding the controls. */
export const narrowListClosed = defineFixture({
  width: 760,
  setup: railOff,
  render: () => (
    <div className="bg-shell-frame">
      <TopBar crumb={WORKSPACE_CRUMB} listOpen={false} />
    </div>
  )
})

function Shell(): React.JSX.Element {
  return (
    <ConfirmationDialogProvider>
      <div className="flex h-[520px] flex-col bg-shell-frame">
        <TopBar crumb={WORKSPACE_CRUMB} />
        <div className="flex min-h-0 flex-1 pr-1.5 pb-1.5">
          <div className="flex w-[284px] shrink-0 flex-col bg-worktree-sidebar text-worktree-sidebar-foreground">
            <SidebarContentViewport>
              <SidebarNav />
              <SidebarHeader onWorkspaceBoardMenuOpenChange={() => {}} />
            </SidebarContentViewport>
            <SidebarToolbar workspaceBoardOpen={false} onWorkspaceBoardToggle={() => {}} />
          </div>
          <div className="flex min-w-0 flex-1 flex-col overflow-hidden rounded-md border border-sidebar-border bg-background">
            <div className="h-(--app-header-height) shrink-0 border-b border-sidebar-border" />
          </div>
        </div>
      </div>
    </ConfirmationDialogProvider>
  )
}

/** The bar over the left list and the workspace card: the list starts at its sections, pages sit in the footer menu. */
export const shell = defineFixture({
  width: 1440,
  setup: railOff,
  render: () => <Shell />
})

/** The footer's app tools menu open. */
export const appToolsOpen = defineFixture({
  width: 1440,
  setup: railOff,
  render: () => <Shell />,
  interact: async (frame: HTMLElement) => {
    const trigger = frame.querySelector<HTMLElement>('[data-topo-destinations-trigger]')
    trigger?.focus()
    trigger?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    await new Promise((resolve) => setTimeout(resolve, 300))
  }
})
