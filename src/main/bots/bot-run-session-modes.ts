import type { StructuredAgentSessionRuntimeDeps } from '../runtime/agent-session/installation/structured-agent-session-runtime-contract'
import type { BotRunSessionReads } from './look-around/bot-look-around-store'

/** How a bot's look, tidy-up and automation-preview sessions run and end. */
export function botRunSessionModes(
  lookAround: BotRunSessionReads
): Required<Pick<StructuredAgentSessionRuntimeDeps, 'readOnlySession' | 'quietTurnEnd'>> {
  return {
    // A look and an automation preview read through its allow-list; a tidy-up only replies.
    readOnlySession: (sessionId) =>
      lookAround.botOfLook(sessionId) !== null || lookAround.botOfPreview(sessionId) !== null
        ? 'look-around'
        : lookAround.botOfTidyUp(sessionId) !== null
          ? 'reply-only'
          : null,
    quietTurnEnd: (sessionId, outcome, usageLimited) =>
      lookAround.lookTurnIsQuiet(sessionId, outcome, usageLimited === true)
  }
}
