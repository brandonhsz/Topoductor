// An topod's browser engine is a Topo app it starts without pairing; topod is the caller on its socket.
let sidecarAppName: string | undefined

export function markBrowserEngineSidecarLaunch(appName: string): void {
  sidecarAppName = appName
}

export function getBrowserEngineSidecarAppName(): string | undefined {
  return sidecarAppName
}

/** True in an topod's browser engine, whose runtime calls come from that topod, not from agents. */
export function isBrowserEngineSidecarLaunch(): boolean {
  return sidecarAppName !== undefined
}
