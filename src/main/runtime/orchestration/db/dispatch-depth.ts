import { dispatchWithoutGitHub } from '../workers/launch/worker-without-github-mark'
import { OrchestrationStore } from './orchestration-store'
import { createDispatchCreatorEvaluation } from './dispatch-creator-evaluation'
import { requireOrchestrationAdmission } from '../addressing/orchestration-admission'
import { canonicalTopoSessionId } from '../addressing/session-lineage/canonical-topo-session-id'

import type { OrchestrationDb } from './orchestration-db'
import { isOnePerson, OWNER_ACTS_FOR, type BotRequestAsker } from '#shared/bots/access/bot-acts-for'
import { stampedActsFor } from '../../../bots/access/bot-stamped-askers'
import {
  isTopoSessionId,
  type TopoSessionId
} from '#shared/agent-session/identity/topo-session-address'
import type { DispatchContextRow, RemoteDispatchAttachmentRow } from './orchestration-records'
import { potentiallyLiveRemoteAttachmentSql } from './federation/remote-attachment-liveness'
import {
  DISPATCH_CONTEXT_COLUMN_LIST,
  REMOTE_DISPATCH_ATTACHMENT_COLUMN_LIST
} from './row-column-lists'

export type DispatchCreatorTurnSource = NonNullable<DispatchContextRow['creator_turn_source']>

/** The system root is internal host-local coordinator code; never let callers select it to bypass depth. */
export type DispatchCreator = (
  | { kind: 'system' }
  | {
      kind: 'terminal'
      handle: string
      paneKey?: string
      /** Remote attachment matching requires the exact incarnation; local rows do not. */
      processIncarnation?: string
      /** A structured worker's bare Topo session id, recorded beside its handle. */
      topoSessionId?: TopoSessionId | null
      turnSource?: DispatchCreatorTurnSource
      answerDeliveryId?: string
    }
  /** A structured session with no terminal handle, identified by its Topo session id alone. */
  | {
      kind: 'session'
      topoSessionId: TopoSessionId
      turnSource?: DispatchCreatorTurnSource
      answerDeliveryId?: string
    }
) & {
  /** Whose work a Dispatch it creates is (`DispatchStarter`), stamped on the row once. */
  starter?: string
  /** Whom the turn that starts it is for (`startedWorkIsFor`). */
  startedFor?: readonly BotRequestAsker[]
}

/** Creator identity to persist on a new row, so depth can later tell delegation from bookkeeping. */
export function recordedCreatorIdentity(creator: DispatchCreator): {
  creatorHandle: string | null
  creatorPaneKey: string | null
  creatorTopoSessionId: TopoSessionId | null
  creatorTurnSource: DispatchCreatorTurnSource | null
  creatorAnswerDeliveryId: string | null
  creatorStarter: string | null
  creatorStartedFor: readonly BotRequestAsker[] | null
} {
  const creatorStarter = creator.starter ?? null
  const creatorStartedFor = creator.startedFor ?? null
  if (creator.kind === 'system') {
    return {
      creatorHandle: null,
      creatorPaneKey: null,
      creatorTopoSessionId: null,
      creatorTurnSource: null,
      creatorAnswerDeliveryId: null,
      creatorStarter,
      creatorStartedFor
    }
  }
  const creatorTurnSource = creator.turnSource ?? null
  const creatorAnswerDeliveryId = creator.answerDeliveryId ?? null
  if (creator.kind === 'session') {
    return {
      creatorHandle: null,
      creatorPaneKey: null,
      creatorTopoSessionId: creator.topoSessionId,
      creatorTurnSource,
      creatorAnswerDeliveryId,
      creatorStarter,
      creatorStartedFor
    }
  }
  return {
    creatorHandle: creator.handle,
    creatorPaneKey: creator.paneKey ?? null,
    creatorTopoSessionId: creator.topoSessionId ?? null,
    creatorTurnSource,
    creatorAnswerDeliveryId,
    creatorStarter,
    creatorStartedFor
  }
}

export type RecordedCreatorIdentity = ReturnType<typeof recordedCreatorIdentity>

export type CreatorTurnSourcePredecessor = {
  creator_handle: string | null
  creator_topo_session_id: string | null
  creator_turn_source: DispatchCreatorTurnSource | null
  creator_answer_delivery_id?: string | null
  acts_for?: string | null
}

function sameCreatorParty(
  creator: Pick<RecordedCreatorIdentity, 'creatorHandle' | 'creatorTopoSessionId'>,
  predecessor: Pick<CreatorTurnSourcePredecessor, 'creator_handle' | 'creator_topo_session_id'>
): boolean {
  if (creator.creatorTopoSessionId && predecessor.creator_topo_session_id) {
    if (!isTopoSessionId(predecessor.creator_topo_session_id)) {
      return false
    }
    return (
      canonicalTopoSessionId(creator.creatorTopoSessionId) ===
      canonicalTopoSessionId(predecessor.creator_topo_session_id)
    )
  }
  return Boolean(creator.creatorHandle && creator.creatorHandle === predecessor.creator_handle)
}

/** A same-creator retry or follow-up keeps `'connector'` when the current turn has no source of its own,
 *  and the request it answers while whoever asked that one goes on with it. */
export function inheritConnectorTurnSource(
  creator: RecordedCreatorIdentity,
  predecessors: readonly (CreatorTurnSourcePredecessor | undefined)[]
): RecordedCreatorIdentity {
  if (creator.creatorTurnSource !== null) {
    return creator
  }
  const inherited = predecessors.find(
    (earlier) => earlier?.creator_turn_source === 'connector' && sameCreatorParty(creator, earlier)
  )
  return inherited
    ? {
        ...creator,
        creatorTurnSource: 'connector',
        creatorAnswerDeliveryId: isOnePerson([
          ...(inherited.acts_for ? stampedActsFor(inherited.acts_for) : OWNER_ACTS_FOR),
          ...(creator.creatorStartedFor ?? [])
        ])
          ? (inherited.creator_answer_delivery_id ?? null)
          : null
      }
    : creator
}

/** The live Dispatch this creator is itself working on, found the way its identity is recorded. */
function findActiveDispatchForCreator(
  db: OrchestrationDb,
  creator: Exclude<DispatchCreator, { kind: 'system' }>
): DispatchContextRow | undefined {
  if (creator.kind === 'terminal') {
    return db.dispatchLookup.findActiveDispatchForAssignee(creator.handle, creator.paneKey)
  }
  const row = db.db
    .prepare(
      `SELECT ${DISPATCH_CONTEXT_COLUMN_LIST} FROM dispatch_contexts
       WHERE assignee_topo_session_id = ? AND status IN ('pending', 'dispatched')
       ORDER BY rowid DESC LIMIT 1`
    )
    .get(creator.topoSessionId)
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: The schema-pinned complete Dispatch projection returns one Dispatch row or undefined; the adapter exposes unknown.
  return row as DispatchContextRow | undefined
}

/** Match pane and exact incarnation; stored remote handles can lag a remint. */
function findPotentiallyLiveAttachmentsForCreator(
  db: OrchestrationDb,
  creator: Extract<DispatchCreator, { kind: 'terminal' }>
): RemoteDispatchAttachmentRow[] {
  if (!creator.paneKey || !creator.processIncarnation) {
    return []
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: The schema-pinned attachment projection returns RemoteDispatchAttachmentRow rows; the adapter exposes unknown.
  const rows = db.db
    .prepare(
      `SELECT ${REMOTE_DISPATCH_ATTACHMENT_COLUMN_LIST} FROM remote_dispatch_attachments
       WHERE process_incarnation = ?
         AND pane_key IS NOT NULL
         AND ${potentiallyLiveRemoteAttachmentSql()}`
    )
    .all(creator.processIncarnation) as RemoteDispatchAttachmentRow[]

  return rows
}
export function liveDispatchCreatorEvaluation(db: OrchestrationDb, creator: DispatchCreator) {
  return createDispatchCreatorEvaluation(creator, {
    local: () =>
      creator.kind === 'system' ? undefined : findActiveDispatchForCreator(db, creator),
    remote: () =>
      creator.kind === 'terminal' ? findPotentiallyLiveAttachmentsForCreator(db, creator) : []
  })
}

export class DispatchDepthStore extends OrchestrationStore {
  /** The row depth reads, one indexed lookup. */
  liveDispatchOf(creator: DispatchCreator): DispatchContextRow | undefined {
    return creator.kind === 'system'
      ? undefined
      : findActiveDispatchForCreator(this.orchestration, creator)
  }

  /** Whether the creator's own live Dispatch starts its workers as chats. */
  creatorStartsChatWorkers(creator: DispatchCreator): boolean {
    return this.liveDispatchOf(creator)?.chat_lineage === 1
  }

  /** Whether the creator's own live Dispatch was ordered without GitHub. */
  creatorIsWithoutGitHub(creator: DispatchCreator): boolean {
    return dispatchWithoutGitHub(this.orchestration, this.liveDispatchOf(creator)?.id)
  }

  resolveCreatorDepth(creator: DispatchCreator): number {
    return (
      requireOrchestrationAdmission(
        liveDispatchCreatorEvaluation(this.orchestration, creator).childDepth(Infinity)
      ) - 1
    )
  }

  resolveCreatorDispatchId(creator: DispatchCreator): string | null {
    return requireOrchestrationAdmission(
      liveDispatchCreatorEvaluation(this.orchestration, creator).creatorId()
    )
  }

  resolveChildDispatchDepth(creator: DispatchCreator, maxDepth: number): number {
    return requireOrchestrationAdmission(
      liveDispatchCreatorEvaluation(this.orchestration, creator).childDepth(maxDepth)
    )
  }
}
