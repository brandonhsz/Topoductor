import { useEffect } from 'react'
import { useRefreshHostClient } from '../transport/connection/host-client-hooks'
import { startTopoAccountDeviceLinking } from './topo-account-runtime'

/** Pairs the Topo account's hosts while the app is open; a leaf so it never re-renders the root. */
export function TopoAccountDeviceLinker(): null {
  const refreshHostClient = useRefreshHostClient()
  useEffect(() => startTopoAccountDeviceLinking({ refreshHostClient }), [refreshHostClient])
  return null
}
