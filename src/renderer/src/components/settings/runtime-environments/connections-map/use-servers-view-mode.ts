import { useCallback, useState } from 'react'

export type ServersViewMode = 'list' | 'map'

const SERVERS_VIEW_MODE_STORAGE_KEY = 'topo.settings.servers.viewMode'

export function readServersViewMode(): ServersViewMode {
  try {
    return localStorage.getItem(SERVERS_VIEW_MODE_STORAGE_KEY) === 'map' ? 'map' : 'list'
  } catch {
    return 'list'
  }
}

/** Per-renderer preference; storage can be unavailable (private web sessions), so it degrades to List. */
export function useServersViewMode(): [ServersViewMode, (mode: ServersViewMode) => void] {
  const [mode, setMode] = useState<ServersViewMode>(readServersViewMode)
  const update = useCallback((next: ServersViewMode) => {
    setMode(next)
    try {
      localStorage.setItem(SERVERS_VIEW_MODE_STORAGE_KEY, next)
    } catch {
      // The choice still applies for this visit.
    }
  }, [])
  return [mode, update]
}
