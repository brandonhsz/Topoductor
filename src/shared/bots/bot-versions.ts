// A bot's saved versions of its soul, own tools and automations, kept by Topo outside the bot's home.
import * as z from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'

export const BOT_VERSION_PARTS = ['soul', 'tools', 'automations'] as const
export type BotVersionPart = (typeof BOT_VERSION_PARTS)[number]

/** Versions kept for each part, newest first. */
export const BOT_VERSIONS_KEPT = 30

export const BotVersionAuthorSchema = lazyZodSchema(() =>
  z.discriminatedUnion('kind', [
    /** Seen at the end of a turn of this chat. */
    z.object({ kind: z.literal('chat'), sessionId: z.string() }),
    /** Seen between turns: Settings, another device, or an editor. */
    z.object({ kind: z.literal('outside') }),
    /** A restore of version `of`. */
    z.object({ kind: z.literal('restore'), of: z.string() })
  ])
)

export type BotVersionAuthor = z.infer<typeof BotVersionAuthorSchema>

export const BotVersionSchema = lazyZodSchema(() =>
  z.object({
    id: z.string(),
    at: z.number(),
    part: z.enum(BOT_VERSION_PARTS),
    by: BotVersionAuthorSchema,
    /** The part as it was saved; redacted where it held something secret-looking. */
    text: z.string(),
    /** False when `text` was redacted: restoring it would write the redaction. */
    restorable: z.boolean()
  })
)

export type BotVersion = z.infer<typeof BotVersionSchema>

/** A version as Settings shows it, with the chat it came from named. */
export type BotVersionView = BotVersion & { chat: string | null }

/** One automation as a version keeps it: what an edit can change and a restore can put back. */
export const BotVersionAutomationSchema = lazyZodSchema(() =>
  z.object({
    id: z.string(),
    name: z.string(),
    prompt: z.string(),
    rrule: z.string(),
    dtstart: z.number(),
    timezone: z.string(),
    enabled: z.boolean()
  })
)

export type BotVersionAutomation = z.infer<typeof BotVersionAutomationSchema>

/** Lines in `after` that `before` lacks, and the reverse; a version list's short summary. */
export function botVersionLineChange(
  before: string | null,
  after: string
): { added: number; removed: number } {
  const count = (lines: readonly string[]) => {
    const counts = new Map<string, number>()
    for (const line of lines) {
      counts.set(line, (counts.get(line) ?? 0) + 1)
    }
    return counts
  }
  const was = count(before === null ? [] : before.split('\n'))
  const now = count(after.split('\n'))
  let added = 0
  let removed = 0
  for (const [line, n] of now) {
    added += Math.max(0, n - (was.get(line) ?? 0))
  }
  for (const [line, n] of was) {
    removed += Math.max(0, n - (now.get(line) ?? 0))
  }
  return { added, removed }
}
