import * as z from 'zod'
import { lazyZodSchema } from '../../schema/lazy-zod-schema'

/** The durations Topo Cloud offers too (cloud/apps/topo-cloud web-session-routes.ts). */
export const WEB_SESSION_TTL_MINUTES = [30, 60, 120, 240, 480, 720] as const

export const WebSessionStart = lazyZodSchema(() =>
  z.object({
    ttlMinutes: z
      .number()
      .refine((value) => (WEB_SESSION_TTL_MINUTES as readonly number[]).includes(value))
  })
)

export const WebSessionTarget = lazyZodSchema(() =>
  z.object({ sessionId: z.string().min(1).max(128) })
)

export type WebSessionLink = { sessionId: string; url: string; expiresAt: number }
export type WebSessionListing = { sessions: { sessionId: string; expiresAt: number }[] }
