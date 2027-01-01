// A bot's action rules where its agent calls a shell: a command Topo recognizes as a held-back kind
// of action is refused or sent to its owner to approve. It matches what it can see in the command,
// wrappers included; a command built at run time can still slip past it.
import {
  BOT_ACTION_KINDS,
  botActionChoice,
  type BotActionKind,
  type BotActionRules
} from '../../shared/bots/bot-action-rules'

const TOPO = String.raw`(?:topo|"?\$\{?TOPO_CLI_COMMAND(?::-topo)?\}?"?)`
const GH = String.raw`\bgh\s+`

/** Each kind's commands. A part may sit anywhere in a chain, a subshell or `bash -c '…'`. */
const KIND_PATTERNS: Record<BotActionKind, readonly RegExp[]> = {
  merge: [
    new RegExp(String.raw`${GH}pr\s+merge\b`),
    new RegExp(String.raw`${GH}api\b[^\n;&|]*\/pulls\/\d+\/merge\b`)
  ],
  review: [
    new RegExp(
      String.raw`${GH}pr\s+review\b[^\n;&|]*(?:--approve\b|--request-changes\b|\s-a\b|\s-r\b)`
    )
  ],
  close: [new RegExp(String.raw`${GH}(?:issue|pr)\s+close\b`)],
  forcePush: [
    /\bgit\s+push\b[^\n;&|]*(?:\s--force(?:-with-lease|-if-includes)?\b|\s-[a-zA-Z]*f[a-zA-Z]*\b|\s\+\S)/
  ],
  post: [
    new RegExp(String.raw`${TOPO}\s+bot\s+reply\b`),
    new RegExp(String.raw`${TOPO}\s+slack\s+(?:post|edit|delete|attach|canvas|scheduled|pin)\b`),
    new RegExp(String.raw`${GH}(?:issue|pr)\s+comment\b`)
  ],
  send: [
    new RegExp(String.raw`${TOPO}\s+gmail\s+send\b`),
    new RegExp(String.raw`${TOPO}\s+calendar\s+(?:create|update|delete|respond)\b`)
  ]
}

const KIND_NAMES: Record<BotActionKind, string> = {
  merge: 'merging a pull request',
  review: 'approving or requesting changes on a pull request',
  close: 'closing an issue or pull request',
  forcePush: 'force-pushing',
  post: 'posting or changing a message or comment',
  send: 'sending email or changing the calendar'
}

/** The held-back kinds of action a shell command takes, as far as its text shows. */
export function commandActionKinds(command: string): BotActionKind[] {
  const text = command.replace(/\\\r?\n/g, ' ')
  return BOT_ACTION_KINDS.filter((kind) =>
    KIND_PATTERNS[kind].some((pattern) => pattern.test(text))
  )
}

export type BotActionDecision =
  | { decision: 'deny'; reason: string }
  | { decision: 'ask'; reason: string }
  | null

/** Topo's answer to a shell command under the bot's rules: never refuses, ask needs its owner,
 *  and anything else is left to the session's own permission mode (null). */
export function botActionCommandDecision(
  rules: BotActionRules | undefined,
  command: unknown
): BotActionDecision {
  if (typeof command !== 'string') {
    return null
  }
  const kinds = commandActionKinds(command)
  const never = kinds.find((kind) => botActionChoice(rules, kind) === 'never')
  if (never) {
    return {
      decision: 'deny',
      reason: `Your owner turned off ${KIND_NAMES[never]} for this bot. Don't retry it another way; tell them what you would have done instead.`
    }
  }
  const ask = kinds.find((kind) => botActionChoice(rules, kind) === 'ask')
  return ask
    ? { decision: 'ask', reason: `Your owner approves ${KIND_NAMES[ask]} for this bot.` }
    : null
}

const SHELL_TOOLS: ReadonlySet<string> = new Set(['Bash', 'PowerShell'])

/** The same answer for a Claude tool call: only its shell tools carry commands. */
export function botActionToolDecision(
  rules: BotActionRules | undefined,
  toolName: string,
  input: unknown
): BotActionDecision {
  if (!SHELL_TOOLS.has(toolName) || typeof input !== 'object' || input === null) {
    return null
  }
  return 'command' in input ? botActionCommandDecision(rules, input.command) : null
}
