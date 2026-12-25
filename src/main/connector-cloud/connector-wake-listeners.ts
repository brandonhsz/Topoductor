// The connector's wake socket also says when this host's other cloud loops should poll: the cloud
// wakes a host for web-session commands and account-device offers, not only connector work.
const listeners = new Set<() => void>()

export function onConnectorWake(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function publishConnectorWake(): void {
  for (const listener of listeners) {
    try {
      listener()
    } catch (error) {
      console.warn('[connector] wake listener failed', error)
    }
  }
}
