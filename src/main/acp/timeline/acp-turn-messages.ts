import type { AcpItemOwnership } from './acp-item-ownership'
import { hasStructuredPlanSteps } from './acp-plan-update'
import type { AcpMessageOwner, AcpOwnershipReader } from '../journal/acp-ownership-reader'
import type { SessionUpdate } from '../generated/acp-protocol.generated'
import type { ProviderTimelineTextChannel } from '../../native-chat/agent-session-timeline/provider-timeline-event'
import { providerTimelineKeyPart } from '../../native-chat/agent-session-timeline/provider-timeline-identity'

/** Unnumbered chunks without a messageId share one stream so a channel switch ends the open message. */
export const ACP_ANONYMOUS_TEXT_STREAM = 'message'

/** One provider message may contain both reasoning and visible text. */
export function acpNamedTextKey(messageId: string, channel: ProviderTimelineTextChannel): string {
  return `message:${JSON.stringify([messageId, channel])}`
}

type MessagePosition = { ordinal: number; channel?: string }

export type AcpTextDrop = {
  reason: 'turn-settled' | 'stream-mismatch'
  itemId: string | undefined
  channel: ProviderTimelineTextChannel
  threadId: string | undefined
  turnId: string | undefined
  producerAgentId?: string
}

export class AcpTurnMessages {
  private readonly turns = new Map<string, MessagePosition>()
  private readonly planSnapshots = new Map<string, number>()

  constructor(
    private readonly owners: AcpItemOwnership,
    private readonly read?: AcpOwnershipReader,
    private readonly structuredPlanTasks = false
  ) {}

  /** Keep trailing chunks on the provider message's original turn. */
  owner(
    turn: string | undefined,
    update: SessionUpdate,
    settled: (turn: string) => boolean
  ): AcpMessageOwner {
    if (
      (update.sessionUpdate !== 'agent_message_chunk' &&
        update.sessionUpdate !== 'agent_thought_chunk') ||
      !update.messageId
    ) {
      return { turn }
    }
    const key = `message:${providerTimelineKeyPart(update.messageId)}`
    const owner = this.owners.get(key)
    if (owner) {
      return { ...owner, settled: owner.settled || settled(owner.turn) }
    }
    return (
      this.read?.message(update.messageId) ?? {
        turn,
        settled: turn !== undefined && settled(turn)
      }
    )
  }

  observe(turn: string | undefined, update: SessionUpdate | undefined): void {
    if (
      turn !== undefined &&
      (update?.sessionUpdate === 'agent_message_chunk' ||
        update?.sessionUpdate === 'agent_thought_chunk') &&
      update.messageId
    ) {
      this.owners.remember(`message:${providerTimelineKeyPart(update.messageId)}`, turn)
    }
  }

  rejection(
    update: SessionUpdate | undefined,
    owner: AcpMessageOwner,
    threadId: string,
    turnId: string | undefined
  ): AcpTextDrop | undefined {
    if (
      !owner.settled ||
      (update?.sessionUpdate !== 'agent_message_chunk' &&
        update?.sessionUpdate !== 'agent_thought_chunk') ||
      !update.messageId
    ) {
      return undefined
    }
    const channel = update.sessionUpdate === 'agent_thought_chunk' ? 'reasoning' : 'assistant'
    return {
      reason: 'turn-settled',
      itemId: acpNamedTextKey(update.messageId, channel),
      channel,
      threadId,
      turnId
    }
  }

  key(turn: string, update: SessionUpdate): string | undefined {
    if (
      (update.sessionUpdate === 'agent_message_chunk' ||
        update.sessionUpdate === 'agent_thought_chunk') &&
      update.messageId
    ) {
      return acpNamedTextKey(
        update.messageId,
        update.sessionUpdate === 'agent_thought_chunk' ? 'reasoning' : 'assistant'
      )
    }
    if (!this.owners.isLive(turn)) {
      return undefined
    }
    const state = this.turns.get(turn) ?? { ordinal: 0 }
    this.turns.set(turn, state)
    if (
      update.sessionUpdate !== 'agent_message_chunk' &&
      update.sessionUpdate !== 'agent_thought_chunk'
    ) {
      if (
        ['user_message_chunk', 'tool_call', 'tool_call_update', 'plan'].includes(
          update.sessionUpdate
        ) ||
        (this.structuredPlanTasks &&
          (update.sessionUpdate === 'plan_update' || update.sessionUpdate === 'plan_removed'))
      ) {
        state.channel = undefined
      }
      return undefined
    }
    if (state.channel !== update.sessionUpdate) {
      state.ordinal += 1
      state.channel = update.sessionUpdate
    }
    return `turn-message:${JSON.stringify([turn, state.ordinal])}`
  }

  /** Deterministic replay-safe key per structured ACP plan snapshot so later updates bypass settled-tool guards. */
  planSnapshotKey(turn: string | undefined, update: SessionUpdate): string | undefined {
    if (!this.structuredPlanTasks || !hasStructuredPlanSteps(update)) {
      return undefined
    }
    const scope = turn ?? 'thread'
    const ordinal = (this.planSnapshots.get(scope) ?? 0) + 1
    this.planSnapshots.set(scope, ordinal)
    return `acp-plan-snapshot:${JSON.stringify([scope, ordinal])}`
  }

  dispose(): void {
    this.turns.clear()
    this.planSnapshots.clear()
  }

  end(turn: string): void {
    this.turns.delete(turn)
    this.planSnapshots.delete(turn)
  }
}
