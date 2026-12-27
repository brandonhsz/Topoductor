import { app } from 'electron'
import { isLinuxWaylandSession } from '../../../shared/app-lifecycle/launch/linux-wayland-session'

/** Global shortcuts on Wayland go through the desktop portal, which Chromium keeps behind a feature flag. */
export function enableWaylandGlobalShortcuts(): void {
  if (!isLinuxWaylandSession({ platform: process.platform, env: process.env })) {
    return
  }
  const existing = app.commandLine.getSwitchValue('enable-features')
  app.commandLine.appendSwitch(
    'enable-features',
    [existing, 'GlobalShortcutsPortal'].filter(Boolean).join(',')
  )
}
