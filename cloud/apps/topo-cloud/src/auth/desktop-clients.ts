// Public desktop clients: topo-desktop signs in from the app, the server ids from headless hosts
// (orca-server is the desktop's TOPO_CLOUD_SERVER_CLIENT_ID default), topo-mobile from the phone app
// through the same code page as a headless host.
export const DESKTOP_CLIENT_IDS: ReadonlySet<string> = new Set([
  'topo-desktop',
  'orca-server',
  'topo-server',
  'topo-mobile'
])

export const SERVER_SIGN_IN_CODE_PAGE_PATH = '/v1/desktop/auth/server-sign-in/code'

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]'])

export function isKnownDesktopClient(clientId: string): boolean {
  return DESKTOP_CLIENT_IDS.has(clientId)
}

/** The desktop's loopback callback, or this cloud's own page that shows a code to paste. */
export function isAllowedRedirectUri(redirectUri: string, origin: string): boolean {
  if (redirectUri === `${origin}${SERVER_SIGN_IN_CODE_PAGE_PATH}`) {
    return true
  }
  let url: URL
  try {
    url = new URL(redirectUri)
  } catch {
    return false
  }
  return (
    url.protocol === 'http:' &&
    LOOPBACK_HOSTS.has(url.hostname) &&
    url.pathname === '/auth/callback' &&
    !url.username &&
    !url.password &&
    !url.search &&
    !url.hash
  )
}
