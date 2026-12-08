import { z } from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import { requiredString } from './rpc-param-primitives'

/** Names the thread's host by its id in the relaying host's own server list. */
function linkedThreadHop() {
  return {
    originEnvironmentId: requiredString('Missing origin server'),
    method: requiredString('Missing relayed method'),
    params: z.unknown().optional()
  }
}

export const LinkedThreadSubscribeParams = lazyZodSchema(() => z.object(linkedThreadHop()))

export const LinkedThreadReadParams = lazyZodSchema(() =>
  z.object({
    ...linkedThreadHop(),
    timeoutMs: z.number().int().positive().max(60_000).optional()
  })
)

export const LinkedThreadTerminalChatParams = lazyZodSchema(() =>
  z.object({
    terminalHandle: requiredString('Missing terminal handle')
  })
)
