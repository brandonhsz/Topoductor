import { useState } from 'react'
import type { AgentListInput } from '../agents/agent-list-rows'
import { resolveHomeHostConnectionState } from '../transport/hosts/home-host-auto-connect'

// Counts read before this moment come from an earlier launch's store; only those keep Projects' room.
const HOME_LAUNCHED_AT = Date.now()

/**
 * Workspace rows a computer will likely bring once its first read lands: the workspaces an earlier
 * launch's stored counts last listed. No row is stored (K1), so a cold launch keeps only this much room;
 * counts read since `launchedAt`, or a read that failed, settle it.
 */
export function storedWorkspaceCount(
  input: Pick<AgentListInput, 'hosts' | 'worktreeInfo'>,
  reaching: (hostId: string) => boolean,
  launchedAt: number
): number {
  return input.hosts.reduce((total, host) => {
    const info = input.worktreeInfo[host.id]
    const stored =
      info !== undefined &&
      info.rows === undefined &&
      info.agents === undefined &&
      info.lastSeenAgents === undefined &&
      info.catalogUnavailable !== true &&
      (info.countsProvenAt ?? launchedAt) < launchedAt
    return stored && reaching(host.id) ? total + info.totalWorktrees : total
  }, 0)
}

/**
 * The room Activity's Projects keep on a cold launch for the rows a computer will likely bring from its
 * first connect since launch. Once that first try is over (a retry, a drop, a refused read, a read that
 * landed), the computer's room is gone for the rest of the launch, so a computer that keeps retrying
 * never opens and closes blank rows.
 */
export function useHomeAwaitedRows(
  agentList: AgentListInput,
  autoConnectHostIds: readonly string[],
  hostAttempts: Readonly<Record<string, number>>,
  unreachableHosts: ReadonlySet<string>
): number {
  const { hostStates, hosts, worktreeInfo } = agentList
  const firstTryOver = (hostId: string): boolean => {
    const state = resolveHomeHostConnectionState(hostId, hostStates[hostId], autoConnectHostIds)
    const info = worktreeInfo[hostId]
    return (
      unreachableHosts.has(hostId) ||
      (hostAttempts[hostId] ?? 0) > 0 ||
      !(state === 'connecting' || state === 'handshaking' || state === 'connected') ||
      info?.catalogUnavailable === true ||
      info?.agents !== undefined ||
      (info?.countsProvenAt ?? 0) >= HOME_LAUNCHED_AT
    )
  }
  // Latched for the launch: a retry reports "connecting" again, which must not reopen the room.
  const [overHosts, setOverHosts] = useState<ReadonlySet<string>>(() => new Set())
  const newlyOver = hosts.filter((host) => !overHosts.has(host.id) && firstTryOver(host.id))
  if (newlyOver.length > 0) {
    setOverHosts(new Set([...overHosts, ...newlyOver.map((host) => host.id)]))
  }
  return storedWorkspaceCount(
    agentList,
    (hostId) => !overHosts.has(hostId) && !firstTryOver(hostId),
    HOME_LAUNCHED_AT
  )
}
