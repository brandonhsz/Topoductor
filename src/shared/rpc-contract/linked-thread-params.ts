import { z } from 'zod'
import { requiredString } from './rpc-param-primitives'

/** Names the thread's host by its id in the relaying host's own server list. */
const LinkedThreadHop = {
  originEnvironmentId: requiredString('Missing origin server'),
  method: requiredString('Missing relayed method'),
  params: z.unknown().optional()
}

export const LinkedThreadSubscribeParams = z.object(LinkedThreadHop)

export const LinkedThreadReadParams = z.object({
  ...LinkedThreadHop,
  timeoutMs: z.number().int().positive().max(60_000).optional()
})

export const LinkedThreadTerminalChatParams = z.object({
  terminalHandle: requiredString('Missing terminal handle')
})
