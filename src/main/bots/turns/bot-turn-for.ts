// Whom a bot's running turn acts for, as its Slack actions tell Topo Cloud: another Topo bot
// hears a post as that person, and a read by the owner's turn reads as the owner. Only the owner's own
// turn says owner. A request Topo didn't verify as the chat itself (another session, or none it could
// verify) says none, so its post counts as no one, not even the person its turn started for.
import type { ConnectorTurnFor } from '#shared/connectors/connector-cloud-contract'
import { isTopoSessionId } from '#shared/agent-session/identity/topo-session-address'
import { canonicalTopoSessionId } from '../../runtime/orchestration/addressing/session-lineage/canonical-topo-session-id'
import type { TopoRuntimeService } from '../../runtime/topo-runtime'
import { readBotTurn } from '../../runtime/rpc/methods/orchestration/messaging/bot-recipient'
import {
  accountOf,
  askedBy,
  distinctAskers,
  whoAsked,
  type BotRequestAsker,
  type BotRequestPerson
} from '#shared/bots/access/bot-acts-for'
import { turnActsForOwner, type BotActingTurn } from '../access/bot-request-asker'

/** Whether two ids name one agent session, however each is spelled. */
export const sameSession = (a: string, b: string): boolean =>
  (isTopoSessionId(a) ? canonicalTopoSessionId(a) : a) ===
  (isTopoSessionId(b) ? canonicalTopoSessionId(b) : b)

/** Who asks: the host itself (a run's final result it delivers), or a request with the session Topo
 *  verified it came from; `undefined` when it verified none (a paired client, or no evidence). */
type BotTurnCaller = 'host' | { verifiedSessionId: string | undefined }

/** `known`: the running turn, when the caller already read it. */
export async function botTurnFor(
  runtime: TopoRuntimeService,
  sessionId: string,
  caller: BotTurnCaller,
  known?: BotActingTurn
): Promise<ConnectorTurnFor> {
  if (
    caller !== 'host' &&
    (caller.verifiedSessionId === undefined || !sameSession(caller.verifiedSessionId, sessionId))
  ) {
    return 'none'
  }
  try {
    const turn = known ?? (await runningTurnOf(runtime, sessionId))
    return turnActsForOwner(turn) ? 'owner' : 'someone_else'
  } catch (error) {
    console.warn('[bots] could not read whom a turn acts for', error)
    return 'someone_else'
  }
}

/** The chat's running turn, as every check on whom it acts for reads it. */
export async function runningTurnOf(
  runtime: TopoRuntimeService,
  sessionId: string
): Promise<BotActingTurn> {
  const db = runtime.parts.orchestration.getOrchestrationDb()
  return (await readBotTurn(runtime, db, sessionId)).turn
}

/** Everyone a turn is for (`whomPeopleAreFor`), from the chat's record, its opening message, the turn
 *  it goes on with and the workers whose report woke it. */
export function peopleTurnIsFor(turn: BotActingTurn): BotRequestAsker[] {
  const from = turn.goesOn ?? turn
  const { joinedWork = [] } = turn
  if (from.reportFor) {
    return distinctAskers([...from.reportFor, ...joinedWork])
  }
  const { people, notOwner } = from.isFor ?? { people: turn.askers }
  return distinctAskers([
    ...people,
    ...joinedWork,
    // Woken by mail of nobody's worker, it reads back to the newest message, which the mail may have
    // nothing to do with: everyone it acts for counts.
    ...(from.readBack ? [...from.askers, ...turn.askers] : []),
    ...(notOwner ? [{ kind: 'unknown' as const, notOwner }] : [])
  ])
}

/** Whether `whom` alone wrote the turn, by Topo's record of each message. */
export function wroteAlone(turn: BotActingTurn, whom: BotRequestPerson): boolean {
  const [writer, another] = distinctAskers([...(turn.wrote ?? []), whom])
  return (
    Boolean(turn.wrote?.length) && !another && writer?.kind === 'person' && writer.relayed !== true
  )
}

/** Whoever opened a turn, or whom the work behind the mail that did is for; nobody where Topo keeps no
 *  record of who asked for it. */
export function openerOf(turn: BotActingTurn): readonly BotRequestAsker[] {
  const { reportFor, nobodysMail, isFor } = turn.goesOn ?? turn
  return reportFor ? whoAsked(reportFor) : nobodysMail ? [] : (isFor?.asked ?? [])
}

/** What a turn others wrote in too starts for `whom` brings no permission of theirs. */
export const relayedUnlessAlone = (turn: BotActingTurn, whom: BotRequestAsker): BotRequestAsker =>
  whom.kind === 'person' && !wroteAlone(turn, whom) ? { ...whom, relayed: true } : whom

/** Everyone the work a turn starts is for, whoever asked first and marked so: what everything that takes
 *  work into another turn keeps (a request, an item, its question, a helper), here or on another computer. */
export const turnsWorkIsFor = (turn: BotActingTurn): BotRequestAsker[] =>
  distinctAskers([...openerOf(turn).map(askedBy), ...peopleTurnIsFor(turn)]).map((one) =>
    relayedUnlessAlone(turn, one)
  )

/** The one a list of people comes to: the owner, a teammate with full access counting as them; the one
 *  person who may only ask; or someone Topo can't name. */
export function whomPeopleAreFor(
  people: readonly BotRequestAsker[],
  hasFullAccess: (accountId: string) => boolean,
  /** For what a bot's team lets them change: a person added by hand counts by their account too. */
  changesOnTeam = false
): BotRequestAsker {
  const [person, another] = people.filter((asker): asker is BotRequestPerson => {
    if (asker.kind !== 'person' || asker.role === 'owner') {
      return false
    }
    const accountId = changesOnTeam
      ? accountOf(asker, true)
      : asker.source === 'topo'
        ? asker.userId
        : asker.viaAccount
    return !accountId || !hasFullAccess(accountId)
  })
  const unnamed = people.filter((asker) => asker.kind === 'unknown')
  if (another || unnamed.some(({ notOwner }) => notOwner) || (person && unnamed.length > 0)) {
    return { kind: 'unknown', notOwner: true }
  }
  return person ?? { kind: unnamed.length === people.length ? 'unknown' : 'owner' }
}
