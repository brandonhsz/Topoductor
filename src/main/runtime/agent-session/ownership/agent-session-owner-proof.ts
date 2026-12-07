import type { AgentSessionRecord } from '../../../../shared/agent-session/lifecycle/agent-session-record'
import type { AgentSessionAccountHome } from '../../../../shared/agent-session/lifecycle/agent-session-account-home'
import type { AgentSessionProviderHandleLink } from '../../../../shared/agent-session/lifecycle/agent-session-provider-handle'
import {
  withAcquiredAgentSessionAccount,
  type ClaudeAccountRecipe
} from '../../../../shared/agent-session/lifecycle/agent-session-acquired-account'
import { proveAgentSessionOwner } from './agent-session-lease-transitions'

/** A chat with no conversation yet that launched in another home keeps that home from now on;
 *  one with a conversation never moves, since its history lives where it started. */
export function withMovedAccountHome<T extends AgentSessionRecord>(
  proved: T,
  record: AgentSessionRecord,
  moved: AgentSessionAccountHome | undefined
): T {
  return moved && record.providerHandleChain.length === 0
    ? { ...proved, accountHome: moved }
    : proved
}

/** Construction observation and owner proof share the record's existing transaction. */
export function createAgentSessionOwnerProof(
  mutate: (
    id: string,
    transition: (record: AgentSessionRecord) => AgentSessionRecord
  ) => Promise<AgentSessionRecord>,
  leaseTtlMs: number
) {
  return (args: {
    sessionId: string
    fence: number
    link?: AgentSessionProviderHandleLink
    now: number
    leaseTtlMs?: number
    accountAcquisition?: { generation: string; recipe: ClaudeAccountRecipe }
    /** The home a chat with no conversation yet moved to at this launch. */
    movedAccountHome?: AgentSessionAccountHome
  }): Promise<AgentSessionRecord> =>
    mutate(args.sessionId, (record) =>
      withMovedAccountHome(
        withAcquiredAgentSessionAccount(
          proveAgentSessionOwner({
            record,
            fence: args.fence,
            ...(args.link ? { link: args.link } : {}),
            now: args.now,
            leaseTtlMs: args.leaseTtlMs ?? leaseTtlMs
          }),
          args.accountAcquisition
        ),
        record,
        args.movedAccountHome
      )
    )
}
