import { useMemo } from 'react'
import { countAgentsNeedingYouByHost } from '../agents/agent-list-rows'
import type { MobileHomeData } from '../home/use-mobile-home-data'
import type { HomeAgentEntry, HostWorktreeInfo } from '../worktree/catalog/home-worktree-info'

const ownedBy = (hidden: ReadonlySet<string>, entry: HomeAgentEntry) =>
  entry.bot !== undefined && hidden.has(entry.bot.id)

/** Home's data for the coding tool: Madriguera's bots, their chats and their asks live in its own mode. */
export function useCodeHomeData(data: MobileHomeData, hidden: ReadonlySet<string>): MobileHomeData {
  const { worktreeInfo, agentList, agentsNeedingYou, bots } = data
  const filtered = useMemo(() => {
    if (hidden.size === 0) {
      return null
    }
    const info: Record<string, HostWorktreeInfo> = {}
    for (const [hostId, host] of Object.entries(worktreeInfo)) {
      info[hostId] = host.agents
        ? { ...host, agents: host.agents.filter((entry) => !ownedBy(hidden, entry)) }
        : host
    }
    const asks = agentsNeedingYou.filter((row) => !ownedBy(hidden, row.entry))
    const rows = bots.rows.filter((row) => row.kind !== 'bot' || !hidden.has(row.bot.id))
    return {
      worktreeInfo: info,
      agentList: { ...agentList, worktreeInfo: info },
      agentsNeedingYou: asks,
      needsYouByHost: countAgentsNeedingYouByHost(asks),
      bots: { ...bots, rows, needsYou: rows.reduce((sum, row) => sum + row.needsYou, 0) }
    }
  }, [hidden, worktreeInfo, agentList, agentsNeedingYou, bots])
  return filtered ? { ...data, ...filtered } : data
}
