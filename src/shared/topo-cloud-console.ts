// The Topo web console, where team and admin settings are managed. The desktop only links to it;
// main opens the page in the system browser through a single-use ticket URL from auth.
import type { TopoProfileAuthStatus } from './topo-profiles/topo-profiles'

/** The capability auth sets for accounts that can use the web console. */
export const TOPO_CLOUD_CONSOLE_CAPABILITY = 'billing'

const TOPO_CLOUD_CONSOLE_SECTIONS = ['home'] as const
export type TopoCloudConsoleSection = (typeof TOPO_CLOUD_CONSOLE_SECTIONS)[number]

export type TopoCloudConsoleOpenArgs = { section: TopoCloudConsoleSection }

export type TopoCloudConsoleOpenResult =
  /** `ticketError`: a signed-in desktop's ticket failed or pointed off the allowed origins. */
  | { status: 'opened'; signedIn: boolean; ticketError?: 'failed' | 'rejected' }
  | { status: 'unconfigured' }
  | { status: 'failed'; error: string }

export function isTopoCloudConsoleSection(value: unknown): value is TopoCloudConsoleSection {
  return TOPO_CLOUD_CONSOLE_SECTIONS.some((section) => section === value)
}

/** UI only: the console re-checks access server side. */
export function isTopoCloudConsoleAvailable(auth: TopoProfileAuthStatus | null): boolean {
  return (
    auth?.state === 'connected' && auth.capabilities?.flags[TOPO_CLOUD_CONSOLE_CAPABILITY] === true
  )
}
