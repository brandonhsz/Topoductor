/** Chooses between a Bun slot and the Node slot of the same version installed beside it. */
import {
  topodRuntimePairOf,
  topodSlotToRun
} from '../../../../shared/remote-runtime/topod-distribution/topod-runtime-fallback'
import { errorMessage } from '../../../../shared/errors/error-message'
import {
  moveTopodRecordToNode,
  noteTopodBunFailure,
  readTopodRuntimeFallbackState,
  withTopodActivationLock
} from '../../../../main/managed-server/topod-serve-update-runtime'
import {
  resolveSupervisedTopodSlot,
  type ResolvedActiveTopodSlot,
  type SupervisedTopodBootOptions
} from './serve-topod-slot-resolution'

/** Null for a slot without a usable Node partner, which boots as it always has. */
export async function chooseSupervisedTopodRuntime(
  options: SupervisedTopodBootOptions,
  active: string,
  appVersion: string,
  missing: string | null
): Promise<
  | { kind: 'node'; slot: ResolvedActiveTopodSlot }
  | { kind: 'bun'; node: ResolvedActiveTopodSlot }
  | null
> {
  const target = { conn: options.conn, host: options.host, remoteHome: options.userDataPath }
  const unsaved = (error: unknown): void =>
    options.log?.(`[serve] Could not save the server's runtime choice: ${errorMessage(error)}`)
  try {
    let state = await readTopodRuntimeFallbackState(target)
    if (state && options.unsavedVerdict) {
      state = { ...state, failed: options.unsavedVerdict }
    }
    const pair = state && topodRuntimePairOf(state, active)
    if (!state || !pair) {
      return null
    }
    const node = await resolveSupervisedTopodSlot(options, pair.node, appVersion, () => {})
    if (!node) {
      return null
    }
    if (missing) {
      const reason = `Its slot is missing ${missing}.`
      const noted = await noteTopodBunFailure(
        target,
        active,
        { kind: 'conclusive', reason },
        unsaved
      )
      state = noted?.state ?? state
    }
    if (topodSlotToRun(state, active) === active) {
      return { kind: 'bun', node }
    }
    const decided = state
    options.log?.(
      `[serve] Bun server ${active} is not used on this host: ${decided.failed?.reason ?? ''} Running Node server ${pair.node}.`
    )
    // The choice itself is already saved, so an unwritable record only repeats this at the next boot.
    await withTopodActivationLock(
      target,
      () => moveTopodRecordToNode(target, decided, active),
      () => null
    ).catch(unsaved)
    return { kind: 'node', slot: node }
  } catch (error) {
    options.log?.(`[serve] Could not read the server's runtime choice: ${errorMessage(error)}`)
    return null
  }
}
