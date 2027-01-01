import type { RpcClientContextValue } from '../../../transport/connection/rpc-client-context-contract'
import {
  downloadHostTopoUpdate,
  recheckHostTopoUpdate,
  readHostTopoUpdateState,
  refreshHostTopoRestartImpact,
  restartHostTopoUpdate,
  type HostTopoRestartImpact
} from './host-topo-update'
import { isUpdateTargetConnected } from './host-topo-update-transport'
import { createKeyedUpdateListeners } from './keyed-update-listeners'

const QUIET_LOOK_MS = 15_000

/** The list on screen when the wait was chosen: all that Restart now may stop without asking again. */
type QuietWait = { accepted: HostTopoRestartImpact | null; restartNow: boolean }

/** Updates whose restart waits until nothing it would stop is running. */
const waiting = new Map<string, QuietWait>()
const listeners = createKeyedUpdateListeners()

export const subscribeHostTopoUpdateWaiting = listeners.subscribeKey
export const isHostTopoUpdateWaiting = (key: string): boolean =>
  waiting.has(key) && readHostTopoUpdateState(key).entry?.phase === 'downloaded'

function stopWaiting(key: string): void {
  if (waiting.delete(key)) {
    listeners.notify([key])
  }
}

function stopsNothing(impact: HostTopoRestartImpact | null): boolean {
  return (
    impact?.state === 'ready' &&
    impact.impact.chats.length === 0 &&
    impact.impact.terminalPtyIds.length === 0 &&
    (impact.impact.plainSshTerminals ?? []).length === 0
  )
}

async function restartIfQuiet(connections: RpcClientContextValue, key: string): Promise<void> {
  const { entry, impact } = readHostTopoUpdateState(key)
  if (entry?.phase === 'downloaded' && stopsNothing(impact)) {
    await restartHostTopoUpdate(connections, key, impact)
  }
}

/** The whole update from one tap: it stops to ask only when the restart would stop something. */
async function runHostTopoUpdate(
  connections: RpcClientContextValue,
  key: string,
  name: string
): Promise<void> {
  await downloadHostTopoUpdate(connections, key, name)
  await restartIfQuiet(connections, key)
}

/** Opening an update's sheet starts it, or shows where it already is; out of reach, it only shows. */
export function openHostTopoUpdate(
  connections: RpcClientContextValue,
  key: string,
  name: string
): void {
  const { entry } = readHostTopoUpdateState(key)
  if (!isUpdateTargetConnected(connections, key)) {
    return
  }
  if (!entry) {
    void runHostTopoUpdate(connections, key, name)
  } else if (entry.phase === 'downloaded' && !waiting.has(key)) {
    // The question names what's running now, not when the download finished.
    void refreshHostTopoRestartImpact(connections, key).then(() => restartIfQuiet(connections, key))
  }
}

/** Restarts once nothing would be stopped. It looks while the app is open; a computer that updates itself doesn't need it. */
async function restartHostTopoUpdateWhenQuiet(
  connections: RpcClientContextValue,
  key: string
): Promise<void> {
  if (waiting.has(key)) {
    return
  }
  const wait: QuietWait = { accepted: readHostTopoUpdateState(key).impact, restartNow: false }
  const stillWaiting = (): boolean => waiting.get(key) === wait
  waiting.set(key, wait)
  listeners.notify([key])
  while (isHostTopoUpdateWaiting(key)) {
    await new Promise((resolve) => setTimeout(resolve, QUIET_LOOK_MS))
    if (!stillWaiting()) {
      return
    }
    await refreshHostTopoRestartImpact(connections, key)
    if (!stillWaiting()) {
      return
    }
    // Work that starts at the last moment refuses the restart, and the wait goes on.
    await restartIfQuiet(connections, key)
    if (!stillWaiting()) {
      return
    }
    if (wait.restartNow && isHostTopoUpdateWaiting(key)) {
      restartHostTopoUpdateNow(connections, key)
      return
    }
  }
  stopWaiting(key)
}

/** Restarts now, over what the sheet named; anything newer is named first. */
function restartHostTopoUpdateNow(connections: RpcClientContextValue, key: string): void {
  const wait = waiting.get(key)
  if (wait && readHostTopoUpdateState(key).busy) {
    // The wait is trying a restart right now; if that is refused, this one follows.
    wait.restartNow = true
    return
  }
  stopWaiting(key)
  void (wait
    ? restartHostTopoUpdate(connections, key, wait.accepted)
    : restartHostTopoUpdate(connections, key))
}

/** What an update sheet's buttons do, for whichever screen shows it. */
export function hostTopoUpdateSheetActions(
  connections: RpcClientContextValue,
  key: string,
  name: string
) {
  return {
    onUpdate: () => void runHostTopoUpdate(connections, key, name),
    onRecheck: () =>
      void recheckHostTopoUpdate(connections, key, name).then(() =>
        restartIfQuiet(connections, key)
      ),
    onRestartNow: () => restartHostTopoUpdateNow(connections, key),
    onRestartWhenQuiet: () => void restartHostTopoUpdateWhenQuiet(connections, key)
  }
}
