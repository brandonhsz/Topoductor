// A Topo account web push tapped on this phone hands its `topo` payload to the app as
// topo://push-open?host=…; Topo Cloud's /open-in-topo page builds the same link.
export const WEB_PUSH_OPEN_HOST = 'push-open'

const MAX_PARAM_LENGTH = 512

export type WebPushOpenPayload = {
  topo: {
    hostFingerprint: string
    worktreeId?: string
    paneKey?: string
    executionHost?: string
    notificationId?: string
  }
}

/** The push payload a topo://push-open link carries, or null for any other link. */
export function parseWebPushOpenLink(url: string): WebPushOpenPayload | null {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return null
  }
  // topo://push-open?… parses with the route as host; topo:///push-open?… as path.
  const route = parsed.host || parsed.pathname.replace(/^\/+/, '')
  if (parsed.protocol !== 'topo:' || route !== WEB_PUSH_OPEN_HOST) {
    return null
  }
  const read = (param: string): string | undefined => {
    const value = parsed.searchParams.get(param)?.trim()
    return value ? value.slice(0, MAX_PARAM_LENGTH) : undefined
  }
  const hostFingerprint = read('host')
  if (!hostFingerprint) {
    return null
  }
  const worktreeId = read('worktree')
  const paneKey = read('pane')
  const executionHost = read('exec')
  const notificationId = read('id')
  return {
    topo: {
      hostFingerprint,
      ...(worktreeId ? { worktreeId } : {}),
      ...(paneKey ? { paneKey } : {}),
      ...(executionHost ? { executionHost } : {}),
      ...(notificationId ? { notificationId } : {})
    }
  }
}

/** For Expo Router's system-path redirect, which sees the link without its scheme. */
export function isWebPushOpenPath(path: string): boolean {
  return /^\/*push-open(?:[/?#]|$)/.test(path)
}
