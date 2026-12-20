import React from 'react'
import { TitlebarLeftControls } from '@/app-shell/chrome/TitlebarLeftControls'
import type { AppChromeLayout } from '@/app-shell/chrome/use-app-chrome-layout'
import { TopoCommandPill } from './TopoCommandPill'
import { useTopoShellTopBarShown } from './topo-shell-layout'
import './topo-shell-top-bar.css'

export function TopoShellTopBarRow({
  leftWidth,
  left,
  center
}: {
  /** Lines the left controls up with the open workspace list below; auto when it is closed. */
  leftWidth?: number
  left: React.ReactNode
  center: React.ReactNode
}): React.JSX.Element {
  return (
    <div
      data-topo-top-bar=""
      // Side columns grow equally so the pill stays on the window's center until a side outgrows it.
      className="topo-shell-top-bar grid h-(--app-header-height) min-h-(--app-header-height) shrink-0 grid-cols-[minmax(max-content,1fr)_minmax(0,480px)_minmax(max-content,1fr)] items-center"
    >
      <div className="flex h-full min-w-0 items-center">
        <div
          className="flex h-full items-center"
          style={leftWidth ? { width: leftWidth } : undefined}
        >
          {left}
        </div>
      </div>
      <div className="flex min-w-0 justify-center px-3">{center}</div>
      <div className="flex h-full items-center justify-end">
        <div className="window-controls-titlebar-spacer" aria-hidden />
      </div>
    </div>
  )
}

/**
 * The Topo shell's single header row: traffic lights or logo and app menu, sidebar toggle and history on the left,
 * the command pill in the center, and the window controls' room on the right.
 */
export function TopoShellTopBar({ layout }: { layout: AppChromeLayout }): React.JSX.Element | null {
  const shown = useTopoShellTopBarShown()
  if (!shown) {
    return null
  }
  const listOpen = layout.showSidebar && layout.sidebarOpen
  return (
    <TopoShellTopBarRow
      leftWidth={listOpen ? layout.sidebarWidth : undefined}
      left={<TitlebarLeftControls layout={layout} />}
      center={<TopoCommandPill />}
    />
  )
}
