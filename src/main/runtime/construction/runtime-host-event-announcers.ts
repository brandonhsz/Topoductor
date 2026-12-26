import { announceAgentCliUpdatesFinished } from '../../agent-cli-update/agent-cli-update-events'
import { announceCodexHistorySizeChanges } from '../../codex/history/disk-usage/codex-history-size-events'

/** Host-wide events the runtime forwards to its clients once it is constructed. */
export function announceRuntimeHostEvents(
  emit: Parameters<typeof announceAgentCliUpdatesFinished>[0],
  runtime: { notifyCodexHistorySizeChanged(): void }
): void {
  announceAgentCliUpdatesFinished(emit)
  announceCodexHistorySizeChanges(() => runtime.notifyCodexHistorySizeChanged())
}
