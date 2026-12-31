// The host records why Topo stopped the reply on the cut-turn row for Continue. Unknown wire causes retain the row's words without a named cause.

/** `reboot`: the computer restarted, which ends even agents the terminal host keeps. `move`: the
 *  chat was stopped to go to another computer. */
export const AGENT_SESSION_TOPO_STOP_CAUSES = ['update', 'quit', 'crash', 'reboot', 'move'] as const
/** The row's presentation, so a client that re-words host rows it can't name passes it through. */
export const AGENT_SESSION_TOPO_STOP_PRESENTATION = 'topo-stop'
export type AgentSessionTopoStopCause = (typeof AGENT_SESSION_TOPO_STOP_CAUSES)[number]
export type AgentSessionTopoStop = { cause: AgentSessionTopoStopCause }

export function isAgentSessionTopoStopCause(value: unknown): value is AgentSessionTopoStopCause {
  return AGENT_SESSION_TOPO_STOP_CAUSES.some((cause) => cause === value)
}

/** Nobody chose this stop, so no offer was recorded before it: startup records the cut itself. */
export function isUnplannedAgentSessionTopoStop(
  cause: AgentSessionTopoStopCause | null | undefined
): boolean {
  return cause === 'crash' || cause === 'reboot'
}

/** The stop a row states, when this build knows its cause. */
export function readAgentSessionTopoStop(value: unknown): AgentSessionTopoStop | undefined {
  const cause =
    typeof value === 'object' && value !== null && 'cause' in value ? value.cause : undefined
  return isAgentSessionTopoStopCause(cause) ? { cause } : undefined
}
