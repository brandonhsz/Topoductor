import {
  drainAgentHookSpoolAsync,
  type SpoolRecord
} from '../../../shared/agent-hook-listener/transport/agent-hook-spool'
import { hookRootAnswerDeadline } from '../../../shared/agent-hook-listener/presence/hook-root-attempts'
import { AgentHookServerRuntimeEnv } from './server-runtime-env'
import { ClaudeAgentViewBridge } from '../../claude/agent-view/agent-view-bridge'
import { clearAgentToolCallInputs } from '../tool-events/agent-tool-input-cache'
import { parsePaneKey } from '../../../shared/workspace-layout/stable-pane-id'
import type { AgentHookSource } from '../../../shared/agent-hook-listener/transport/agent-hook-relay'
import type { EnrichedAgentHookEventPayload, NormalizedLocalHook } from './server-types'

export abstract class AgentHookServerStatusHookLifecycle extends AgentHookServerRuntimeEnv {
  readonly claudeAgentViews = new ClaudeAgentViewBridge()
  private statusHookInitialization: Promise<void> | null = null

  setStatusHooksEnabled(enabled: boolean): void {
    if (enabled === this.statusHooksEnabled) {
      return
    }
    this.statusHookGeneration += 1
    if (!enabled) {
      clearAgentToolCallInputs()
      this.claudeAgentViews.clear()
      this.flushStatusPersistSync()
      this.stopOpenCodeBinderLoop()
      for (const timer of this.assistantMessageRetryTimers.values()) {
        clearTimeout(timer)
      }
      this.assistantMessageRetryTimers.clear()
      this.clearAllTranscriptPolls()
    }
    this.statusHooksEnabled = enabled
    if (enabled && this.server) {
      void this.initializeStatusHookOwner().catch((error: unknown) => {
        console.error('[agent-hooks] status initialization failed', error)
      })
      this.startOpenCodeBinderLoop()
    }
  }

  protected initializeStatusHookOwner(): Promise<void> {
    this.statusHookInitialization ??= this.loadStatusHookOwner().finally(() => {
      this.statusHookInitialization = null
    })
    return this.statusHookInitialization
  }

  private async loadStatusHookOwner(): Promise<void> {
    const token = this.token
    const statusHookGeneration = this.statusHookGeneration
    if (!this.ownerStateInitialized) {
      // Hydrate before binding so the first live hook sees restored ownership.
      if (this.lastStatusFilePath) {
        this.hydrateLastStatusFromDisk()
      }
      this.captureHydratedAuthorityCommitments()
      // Drain before binding so replay cannot race live hooks.
      if (this.endpointDir) {
        const replayedPaneKeys = new Set<string>()
        // Why: records replay in order, so a per-record allowance would add up across panes.
        const answerBy = hookRootAnswerDeadline()
        await drainAgentHookSpoolAsync({
          endpointDir: this.endpointDir,
          getPersistedLaunchTokenHash: (paneKey) =>
            this.hydratedLaunchTokenHashByPaneKey.get(this.resolvePaneKeyAlias(paneKey)),
          ingest: async (record: SpoolRecord) => {
            if (this.token !== token || this.statusHookGeneration !== statusHookGeneration) {
              throw new Error('Status hook spool replay interrupted')
            }
            await this.ingestSpoolRecord(record, answerBy)
            replayedPaneKeys.add(this.resolvePaneKeyAlias(record.paneKey))
          }
        })
        if (this.token !== token || this.statusHookGeneration !== statusHookGeneration) {
          return
        }
        // Replayed owners may have died while Topo was down; probe each pane once.
        for (const paneKey of replayedPaneKeys) {
          void this.checkAgentPresence(paneKey)
        }
      }
      this.ownerStateInitialized = true
      this.activateClaudeHelperObservations()
    }
  }

  /** Applies a live hook to status; returns the event status accepted for plugin tool hooks. */
  protected ingestLocalHook(
    source: AgentHookSource,
    aliasedBody: unknown
  ): NormalizedLocalHook['event'] {
    const normalized = this.normalizeLocalHookPayload(source, aliasedBody)
    if (source === 'muse' && !normalized.event) {
      this.rearmIgnoredMuseHook(aliasedBody)
    }
    const statusDisposition = normalized.event
      ? this.getAgentStatusDisposition(normalized.event.paneKey, {
          source,
          hookEventName: normalized.event.hookEventName,
          isReplay: normalized.event.isReplay,
          hasExplicitPrompt: normalized.event.hasExplicitPrompt,
          launchToken: normalized.event.launchToken
        })
      : 'suppress'
    let toolCallOwner: typeof normalized.event = null
    if (normalized.event && statusDisposition !== 'suppress') {
      const restartedAuthority =
        statusDisposition === 'restart' && source === 'omp'
          ? this.restoreRetiredStatusRestart(normalized.event.paneKey)
          : undefined
      const event =
        statusDisposition === 'restart'
          ? {
              ...normalized.event,
              launchToken: undefined,
              ...(restartedAuthority
                ? {
                    ...restartedAuthority,
                    tabId: parsePaneKey(restartedAuthority.paneKey)?.tabId
                  }
                : {})
            }
          : normalized.event
      if (statusDisposition === 'restart') {
        // A new session must not inherit the retired one's observation order.
        this.observations.rebind(event.paneKey)
      }
      this.recordCurrentAuthorityObservation(event)
      toolCallOwner = event
      const enriched = this.applyObservedLocalHook(event, normalized.onAccepted)
      if (enriched) {
        this.checkAgentPresenceAfterHook(event, enriched)
        this.scheduleAssistantMessageRetry(source, aliasedBody, enriched)
        this.scheduleTranscriptPoll(source, aliasedBody, enriched)
      }
    }
    return toolCallOwner
  }

  // A pane's buffered tool inputs go with its status row, the row's recorded exit, or another agent taking it.
  protected override commitStatusRowMutation(
    before: EnrichedAgentHookEventPayload | null | undefined,
    after: EnrichedAgentHookEventPayload | null | undefined,
    emit = true
  ): boolean {
    if (
      before &&
      (!after || after.agentPresence?.ended || before.payload.agentType !== after.payload.agentType)
    ) {
      clearAgentToolCallInputs(before.paneKey)
    }
    return super.commitStatusRowMutation(before, after, emit)
  }
}
