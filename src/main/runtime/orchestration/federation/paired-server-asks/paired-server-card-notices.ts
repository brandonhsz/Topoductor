import type { TopoRuntimeService } from '../../../topo-runtime'

/** A server's prompt came, went or moved: the agents' Needs you, Home and sidebar rows re-read.
 *  No ids: every agent's. */
export function notifyPairedServerCardsChanged(
  runtime: Pick<TopoRuntimeService, 'notifyBotsChanged'>,
  botIds?: readonly string[]
): void {
  runtime.notifyBotsChanged({ kinds: ['chats', 'bot'], ...(botIds ? { botIds } : {}) })
}
