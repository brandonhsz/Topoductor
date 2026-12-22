import * as z from 'zod'
import { lazyZodSchema } from '../../schema/lazy-zod-schema'
import { PrivateFolderName } from '../../cloud-web-sessions/private-folder-contract'

/** The durations Topo Cloud offers too (cloud/apps/topo-cloud web-session-routes.ts). */
export const WEB_SESSION_TTL_MINUTES = [30, 60, 120, 240, 480, 720] as const

export const WebSessionStart = lazyZodSchema(() =>
  z.object({
    ttlMinutes: z
      .number()
      .refine((value) => (WEB_SESSION_TTL_MINUTES as readonly number[]).includes(value)),
    /** Whoever opens this session reaches only this person's private folder, never projects. */
    privateFolderName: PrivateFolderName.optional()
  })
)

export const WebSessionTarget = lazyZodSchema(() =>
  z.object({ sessionId: z.string().min(1).max(128) })
)

export type WebSessionLink = { sessionId: string; url: string; expiresAt: number }
export type WebSessionListing = {
  /** shareUrl opens the session for anyone holding it; hosts before 1.4.338 omit it. */
  sessions: {
    sessionId: string
    expiresAt: number
    shareUrl?: string
    /** Set when the session reaches only this person's private folder. */
    privateFolderName?: string
  }[]
}
