// What a bot may do on its own, by kind of action: go ahead, ask its owner first, or never.
// Topo holds the commands it recognizes to these rules where the agent calls its tools.
import * as z from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'

export const BOT_ACTION_KINDS = ['merge', 'review', 'close', 'forcePush', 'post', 'send'] as const
export type BotActionKind = (typeof BOT_ACTION_KINDS)[number]

export const BOT_ACTION_CHOICES = ['allow', 'ask', 'never'] as const
export type BotActionChoice = (typeof BOT_ACTION_CHOICES)[number]

export const BotActionRulesSchema = lazyZodSchema(() =>
  z
    .object({
      merge: z.enum(BOT_ACTION_CHOICES).optional(),
      review: z.enum(BOT_ACTION_CHOICES).optional(),
      close: z.enum(BOT_ACTION_CHOICES).optional(),
      forcePush: z.enum(BOT_ACTION_CHOICES).optional(),
      post: z.enum(BOT_ACTION_CHOICES).optional(),
      send: z.enum(BOT_ACTION_CHOICES).optional()
    })
    .strict()
)
export type BotActionRules = z.infer<typeof BotActionRulesSchema>

/** Unset is allow, so a bot made before these rules acts as it always did. */
export function botActionChoice(
  rules: BotActionRules | undefined,
  kind: BotActionKind
): BotActionChoice {
  return rules?.[kind] ?? 'allow'
}

/** Only the kinds an edit names change, so two quick edits never undo each other. */
export function patchBotActionRules(
  rules: BotActionRules | undefined,
  patch: BotActionRules
): BotActionRules {
  return { ...rules, ...patch }
}

/** How many kinds are held back (ask or never), for the settings root's row. */
export function heldBotActionCount(rules: BotActionRules | undefined): number {
  return BOT_ACTION_KINDS.filter((kind) => botActionChoice(rules, kind) !== 'allow').length
}
