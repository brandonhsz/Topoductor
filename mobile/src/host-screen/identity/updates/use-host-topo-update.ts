import { useCallback, useSyncExternalStore } from 'react'
import {
  readHostTopoUpdateState,
  subscribeHostTopoUpdate,
  subscribeHostTopoUpdates,
  type HostTopoUpdate
} from './host-topo-update'

/** The version a restart the phone asked for is heading to, while the computer is away. */
export function useHostTopoRestartingTo(key: string): string | null {
  const restartingTo = (): string | null => {
    const entry = readHostTopoUpdateState(key).entry
    return entry?.phase === 'restarting' ? entry.targetVersion : null
  }
  return useSyncExternalStore(useKeySubscription(key), restartingTo, restartingTo)
}

/** The keys among these whose update passes `due`, joined by newlines: a string, so only a change in
 *  that set re-renders. */
export function useDueHostTopoUpdateKeys(
  keys: readonly string[],
  due: (update: HostTopoUpdate) => boolean
): string {
  const dueKeys = (): string => keys.filter((key) => due(readHostTopoUpdateState(key))).join('\n')
  return useSyncExternalStore(subscribeHostTopoUpdates, dueKeys, dueKeys)
}

export function useHostTopoUpdate(key: string): HostTopoUpdate {
  const snapshot = (): HostTopoUpdate => readHostTopoUpdateState(key)
  return useSyncExternalStore(useKeySubscription(key), snapshot, snapshot)
}

function useKeySubscription(key: string): (listener: () => void) => () => void {
  return useCallback((listener: () => void) => subscribeHostTopoUpdate(key, listener), [key])
}
