// Topo Cloud's /v1/bot-turns routes (cloud/apps/topo-cloud/src/bot-turns): which of an account's
// hosts runs a bot that lives on several.
import { z } from 'zod'
import {
  accountCloudCaller,
  type AccountCloudCallResult,
  type AccountCloudDeps
} from '../account-devices/account-cloud-caller'
import { lazyZodSchema } from '../schema/lazy-zod-schema'

export const TOPO_CLOUD_BOT_TURNS_FLAG = 'bots.turns'

export type BotTurnBeat = {
  mirrorId: string
  /** The turn this host believes it holds; null when it holds none. */
  turn: number | null
  /** Machine ids in takeover order; the cloud keeps only the holder's list. */
  hosts: string[]
  takeoverAfterMs: number
  working: boolean
  revision: number
}

export const BotTurnAnswerSchema = lazyZodSchema(() =>
  z.object({
    mirrorId: z.string(),
    turn: z.number().int().positive(),
    holderMachineId: z.string(),
    heldByYou: z.boolean(),
    expiresInMs: z.number().nonnegative(),
    takeoverAfterMs: z.number().positive(),
    working: z.boolean(),
    revision: z.number().int().nonnegative(),
    offeredTo: z.string().nullable(),
    hosts: z.array(
      z.object({
        machineId: z.string(),
        syncedRevision: z.number(),
        seenMsAgo: z.number().nullable()
      })
    )
  })
)
export type BotTurnAnswer = z.infer<typeof BotTurnAnswerSchema>

export type BotTurnsCloud = {
  beat(machineId: string, bots: BotTurnBeat[]): Promise<AccountCloudCallResult<BotTurnAnswer[]>>
  claim(
    machineId: string,
    mirrorId: string,
    expectedTurn: number
  ): Promise<AccountCloudCallResult<{ granted: boolean; bot: BotTurnAnswer }>>
  offer(
    machineId: string,
    mirrorId: string,
    turn: number,
    to: string | null
  ): Promise<AccountCloudCallResult<null>>
  leave(
    machineId: string,
    mirrorId: string,
    turn: number
  ): Promise<AccountCloudCallResult<null>>
}

const CALL_TIMEOUT_MS = 15_000

export function createBotTurnsCloud(deps: AccountCloudDeps): BotTurnsCloud {
  const { post, run } = accountCloudCaller(deps)
  const call = (path: string, body: Record<string, unknown>) =>
    run((token) => post(`v1/bot-turns/${path}`, token, body, CALL_TIMEOUT_MS))
  return {
    beat: (machineId, bots) =>
      run(
        async (token) =>
          z
            .object({ bots: z.array(BotTurnAnswerSchema) })
            .parse(await post('v1/bot-turns/beat', token, { machineId, bots }, CALL_TIMEOUT_MS))
            .bots
      ),
    claim: (machineId, mirrorId, expectedTurn) =>
      run(async (token) =>
        z
          .object({ granted: z.boolean(), bot: BotTurnAnswerSchema })
          .parse(
            await post(
              'v1/bot-turns/claim',
              token,
              { machineId, mirrorId, expectedTurn },
              CALL_TIMEOUT_MS
            )
          )
      ),
    offer: async (machineId, mirrorId, turn, to) => {
      const answer = await call('offer', { machineId, mirrorId, turn, to })
      return answer.status === 'ok' ? { status: 'ok', value: null } : answer
    },
    leave: async (machineId, mirrorId, turn) => {
      const answer = await call('leave', { machineId, mirrorId, turn })
      return answer.status === 'ok' ? { status: 'ok', value: null } : answer
    }
  }
}
