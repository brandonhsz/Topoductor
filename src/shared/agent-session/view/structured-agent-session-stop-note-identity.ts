import { parseAgentJournalItemKey } from '../journal/agent-session-journal-item-key'

const STOP_NOTE_PREFIX = 'stop:'

/** The status line Topo writes when it stops a turn; see the host's stop-note identity. */
export function isStructuredAgentSessionStopNote(itemId: string): boolean {
  const identity = parseAgentJournalItemKey(itemId)
  return identity?.provider === 'topo' && identity.clientMessageId.startsWith(STOP_NOTE_PREFIX)
}
