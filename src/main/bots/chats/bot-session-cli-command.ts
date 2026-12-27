// The Topo CLI name a session's launch gave its agent, for the notes its later turns carry.
import { readAgentSessionRecordStore } from '../../runtime/orchestration/addressing/session-lineage/structured-session-lineage'
import { botTopoCliCommand } from '../turns/bot-topo-cli-command'

export function botSessionCliCommand(sessionId: string): string {
  const record = readAgentSessionRecordStore()?.getRecord(sessionId)
  return botTopoCliCommand(record?.provider, record?.location)
}
