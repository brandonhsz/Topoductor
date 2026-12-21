// A bot that lives on several computers: which one has its turn, read from the bot's host, and
// asking for the turn on that host.
import { useEffect, useState } from 'react'
import * as z from 'zod'
import {
  bindDeferredRpcOperation,
  defineRpcOperation,
  runRpcOperation
} from '../transport/rpc/rpc-operation'
import { rpcResultVariant } from '../transport/rpc/rpc-operation-result-reader'
import type { RpcClient } from '../transport/rpc/rpc-client-contract'

const HostSchema = z.looseObject({
  machineId: z.string(),
  label: z.string(),
  self: z.boolean(),
  holder: z.boolean()
})
const ViewSchema = z.looseObject({
  botId: z.string(),
  here: z.enum(['working', 'elsewhere', 'checking', 'offline', 'handing-over']),
  cloudOff: z.boolean(),
  hosts: z.array(HostSchema)
})
export type PhoneBotMirrorView = z.infer<typeof ViewSchema>

const mirrorStatus = defineRpcOperation({
  name: 'bot-mirror.status',
  method: 'botMirror.status',
  barrier: 'on-settle',
  acceptance: 'success-result-or-skip',
  read: rpcResultVariant('bot-mirror-status', z.looseObject({ bots: z.array(ViewSchema) }))
})

export const mirrorHandOver = bindDeferredRpcOperation(
  defineRpcOperation({
    name: 'bot-mirror.hand-over',
    method: 'botMirror.handOver',
    acceptance: 'require-result-or-throw-message',
    barrier: 'after-caller-barrier',
    read: rpcResultVariant('bot-mirror-handed-over', z.unknown())
  })
)

const HELD_READ_MS = 15_000

/** The bot's view while it lives on several computers; null on one, or from an older host. Read again
 *  every few seconds only while the page shows a shared bot. */
export function usePhoneBotMirror(
  client: RpcClient | null,
  botId: string,
  shown: boolean
): { view: PhoneBotMirrorView | null; reread: () => void } {
  const [view, setView] = useState<PhoneBotMirrorView | null>(null)
  const [round, setRound] = useState(0)
  useEffect(() => {
    if (!client || !shown) {
      return
    }
    let live = true
    void runRpcOperation(client, mirrorStatus, null, { timeoutMs: 5000 })
      .then((reply) => {
        if (live) {
          setView(
            reply.accepted
              ? (reply.value.bots.find((entry) => entry.botId === botId) ?? null)
              : null
          )
        }
      })
      .catch(() => {})
    return () => {
      live = false
    }
  }, [client, botId, shown, round])
  const shared = view !== null
  useEffect(() => {
    if (!shared || !shown) {
      return
    }
    const timer = setTimeout(() => setRound((n) => n + 1), HELD_READ_MS)
    return () => clearTimeout(timer)
  }, [shared, shown, round])
  return { view, reread: () => setRound((n) => n + 1) }
}
