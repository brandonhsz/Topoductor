// What a web session's link carries, as this host's Settings choose it: the repos it lists and
// how far it follows the desktop app (the web client reads `mirror=`; see web-desktop-mirror.ts).
import {
  formatDesktopMirrorChoice,
  type DesktopMirrorChoice
} from '../../shared/settings/desktop-mirror-settings'
import type { GlobalSettings } from '../../shared/settings/global-settings-types'

export type CloudWebSessionScopeSettings = Pick<
  GlobalSettings,
  'cloudWebSessionMirrorSettings' | 'cloudWebSessionMirrorLayout' | 'cloudWebSessionRepoIds'
>

export function cloudWebSessionMirrorOf(
  settings: CloudWebSessionScopeSettings
): DesktopMirrorChoice {
  return {
    settings: settings.cloudWebSessionMirrorSettings !== false,
    layout: settings.cloudWebSessionMirrorLayout !== false
  }
}

/** The host's own list wins; a cloud page that still names repos applies only when it has none. */
export function cloudWebSessionRepoIdsOf(
  settings: CloudWebSessionScopeSettings,
  askedRepoIds?: readonly string[]
): readonly string[] | undefined {
  const chosen = settings.cloudWebSessionRepoIds ?? askedRepoIds
  return chosen && chosen.length > 0 ? chosen : undefined
}

/** Always written, even empty, so the link's choice replaces whatever the browser kept. */
export function withCloudWebSessionMirror(
  webClientUrl: string,
  choice: DesktopMirrorChoice
): string {
  return `${webClientUrl}&mirror=${formatDesktopMirrorChoice(choice)}`
}
