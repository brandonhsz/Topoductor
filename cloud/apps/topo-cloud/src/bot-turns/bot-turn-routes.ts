// A bot that lives on several hosts runs on one at a time. The host with the turn renews it; when it
// stops for longer than the bot allows, another host claims it here and only one claim wins.
import { z } from 'zod'
import { MACHINE_ID } from '../auth/desktop-auth-routes'
import { requireMachineBoundCaller } from '../auth/machine-bound-caller'
import { HttpError, readJsonBody } from '../http/json-endpoint'
import { beatTurn, claimTurn, endTurn, offerTurn, readTurn, type BotTurn } from './bot-turn-store'

const MIRROR_ID = z.uuid()
const TURN = z.number().int().min(1).max(Number.MAX_SAFE_INTEGER)
const REVISION = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER)

const BeatBody = z.object({
  v: z.literal(1),
  machineId: MACHINE_ID,
  bots: z
    .array(
      z.object({
        mirrorId: MIRROR_ID,
        turn: TURN.nullable(),
        hosts: z.array(MACHINE_ID).max(16),
        takeoverAfterMs: z.number().int().min(60_000).max(24 * 60 * 60_000),
        working: z.boolean(),
        revision: REVISION
      })
    )
    .max(64)
})

type PublicTurn = Omit<BotTurn, 'renewedAt' | 'hosts'> & {
  heldByYou: boolean
  expiresInMs: number
  hosts: { machineId: string; syncedRevision: number; seenMsAgo: number | null }[]
}

/** Durations, not timestamps: the hosts' clocks may disagree with this one. */
function publicTurn({ renewedAt, hosts, ...turn }: BotTurn, machineId: string, now: number): PublicTurn {
  return {
    ...turn,
    hosts: hosts.map(({ machineId: id, syncedRevision, seenAt }) => ({
      machineId: id,
      syncedRevision,
      seenMsAgo: seenAt === null ? null : Math.max(0, now - seenAt)
    })),
    heldByYou: turn.holderMachineId === machineId,
    expiresInMs: Math.max(0, renewedAt + turn.takeoverAfterMs - now)
  }
}

/** POST /v1/bot-turns/beat */
export async function beatBotTurns(request: Request) {
  const body = await readJsonBody(request, BeatBody)
  const caller = await requireMachineBoundCaller(request, body.machineId)
  const bots = await Promise.all(
    body.bots.map((beat) => beatTurn(caller.userId, body.machineId, beat))
  )
  const now = Date.now()
  return { v: 1, bots: bots.map((turn) => publicTurn(turn, body.machineId, now)) }
}

const ClaimBody = z.object({
  v: z.literal(1),
  machineId: MACHINE_ID,
  mirrorId: MIRROR_ID,
  expectedTurn: TURN
})

/** POST /v1/bot-turns/claim: `granted` false means another host has it, named in `bot`. */
export async function claimBotTurn(request: Request) {
  const body = await readJsonBody(request, ClaimBody)
  const caller = await requireMachineBoundCaller(request, body.machineId)
  const granted = await claimTurn(caller.userId, body.machineId, body)
  const turn = await readTurn(caller.userId, body.mirrorId)
  if (!turn) {
    throw new HttpError(404, 'bot_turn_unknown')
  }
  return { v: 1, granted, bot: publicTurn(turn, body.machineId, Date.now()) }
}

const OfferBody = z.object({
  v: z.literal(1),
  machineId: MACHINE_ID,
  mirrorId: MIRROR_ID,
  turn: TURN,
  /** Null takes an unanswered offer back. */
  to: MACHINE_ID.nullable()
})

/** POST /v1/bot-turns/offer */
export async function offerBotTurn(request: Request) {
  const body = await readJsonBody(request, OfferBody)
  const caller = await requireMachineBoundCaller(request, body.machineId)
  const turn = await readTurn(caller.userId, body.mirrorId)
  if (!turn) {
    throw new HttpError(404, 'bot_turn_unknown')
  }
  if (body.to !== null && !turn.hosts.some((host) => host.machineId === body.to)) {
    throw new HttpError(409, 'not_a_bot_host')
  }
  if (!(await offerTurn(caller.userId, body.machineId, body))) {
    throw new HttpError(409, 'turn_lost')
  }
  return { v: 1 }
}

const LeaveBody = z.object({
  v: z.literal(1),
  machineId: MACHINE_ID,
  mirrorId: MIRROR_ID,
  turn: TURN
})

/** POST /v1/bot-turns/leave */
export async function endBotTurn(request: Request) {
  const body = await readJsonBody(request, LeaveBody)
  const caller = await requireMachineBoundCaller(request, body.machineId)
  if (!(await endTurn(caller.userId, body.machineId, body.mirrorId, body.turn))) {
    throw new HttpError(409, 'turn_lost')
  }
  return { v: 1 }
}
