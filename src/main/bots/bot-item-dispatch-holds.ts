import type { BotItemDispatchHoldsReader } from '../runtime/orchestration/db/maintenance/settled-run-retirement-holds'
import type { runtimeBotItems } from './items/runtime-bot-items'

/** Dispatches a bot item's cleanup still holds, so settled-run retirement keeps them. */
export function botItemDispatchHoldsReader(
  botItems: () => ReturnType<typeof runtimeBotItems>
): BotItemDispatchHoldsReader & { writeRevision: () => number } {
  return {
    writeRevision: () => botItems().itemWrites.value,
    readHeldDispatches: async (dispatchIds: readonly string[]) => {
      try {
        const store = await botItems().existingStore(false)
        if (!store) {
          return new Set<string>()
        }
        const holds = await store.activeCleanupHolds({
          dispatches: dispatchIds,
          prs: [],
          automations: []
        })
        return holds.verified ? new Set(holds.dispatches) : ('unverified' as const)
      } catch {
        return 'unverified' as const
      }
    }
  }
}
