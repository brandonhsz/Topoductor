// Activity's Projects: every computer's workspaces under the desktop sidebar's project, merged across computers.
import type { ExecutionHostId } from '../../../src/shared/execution-host/execution-host'
import { compareSidebarText } from '../../../src/shared/sidebar-list/sorting/text-order'
import type { WorktreeStatus } from '../../../src/shared/worktree/row-display/worktree-status-rollup'
import { agentRowTimeAt } from '../worktree/agent-lineage/agent-row-display'
import type { HostWorktreeInfo } from '../worktree/catalog/home-worktree-info'
import {
  computerProjectPlace,
  type ComputerProjectCatalog
} from '../worktree/project-sections/computer-project-place'
import { getWorktreeRowIdentity } from '../worktree/row-presentation/worktree-host-row-identity'
import {
  getWorktreeDotStatus,
  hasWorktreeAgentState
} from '../worktree/workspace-list/workspace-list-ordering'
import type { Worktree } from '../worktree/workspace-list/workspace-list-types'

export type HomeWorkspaceRow = {
  key: string
  /** The paired computer the workspace is reached through. */
  hostId: string
  /** Set when it runs on a host that computer relays to (its WSL host or a paired server). */
  executionHost?: Readonly<{ id: ExecutionHostId; label: string }>
  /** The computer it runs on, by name. */
  computer: string
  row: Worktree
  /** Null until a live read says (a stored row carries no agent state). */
  status: WorktreeStatus | null
  needsYou: boolean
  working: boolean
  activityAt: number
  /** The phone is deleting it and the host hasn't accepted yet. */
  deleting?: true
}

export type HomeProjectSection = {
  key: string
  label: string
  /** Needing the user first, then working, then the most recent. */
  rows: HomeWorkspaceRow[]
  needsYouCount: number
  workingCount: number
  activityAt: number
  /** Its place in the desktop's hand-made project order; null where the desktop orders by recency. */
  rank: number | null
}

export type HomeProjectGroupsInput = {
  /** Paired computers in Home's order. */
  hosts: readonly { id: string; name: string }[]
  worktreeInfo: Readonly<Record<string, HostWorktreeInfo | undefined>>
  /** Each paired computer's catalog; absent until it answers. */
  catalogs: Readonly<Record<string, ComputerProjectCatalog | undefined>>
  /** This phone's deletes by paired computer (`useRowDeletes`). */
  deletes?: ReadonlyMap<string, ReadonlyMap<string, number>>
}

export type HomeProjectGroups = {
  sections: HomeProjectSection[]
  /** Computers with a listed workspace; with more than one, each row names its own. */
  computerCount: number
}

// Rank stride per computer, so the first computer's hand order leads and the next one's follows.
const HOST_RANK_STRIDE = 1_000_000

const isNeedsYou = (status: WorktreeStatus | null) => status === 'permission'
const isWorking = (status: WorktreeStatus | null) => status === 'working' || status === 'monitoring'

function rowActivityAt(row: Worktree): number {
  let at = row.lastActivityAt ?? row.createdAt ?? 0
  for (const agent of row.agents ?? []) {
    at = Math.max(at, agentRowTimeAt(agent))
  }
  return Number.isFinite(at) ? at : 0
}

export function compareHomeWorkspaceRows(a: HomeWorkspaceRow, b: HomeWorkspaceRow): number {
  return (
    Number(b.needsYou) - Number(a.needsYou) ||
    Number(b.working) - Number(a.working) ||
    b.activityAt - a.activityAt ||
    compareSidebarText(a.row.displayName || a.row.repo, b.row.displayName || b.row.repo) ||
    (a.key < b.key ? -1 : a.key > b.key ? 1 : 0)
  )
}

/** Projects needing the user first, then the desktop's own order, then the most recent. */
export function compareHomeProjectSections(a: HomeProjectSection, b: HomeProjectSection): number {
  const ranked = (a.rank === null ? 1 : 0) - (b.rank === null ? 1 : 0)
  return (
    Number(b.needsYouCount > 0) - Number(a.needsYouCount > 0) ||
    ranked ||
    (a.rank ?? 0) - (b.rank ?? 0) ||
    b.activityAt - a.activityAt ||
    compareSidebarText(a.label, b.label) ||
    (a.key < b.key ? -1 : a.key > b.key ? 1 : 0)
  )
}

type Listed = {
  hostId: string
  hostIndex: number
  executionHost?: HomeWorkspaceRow['executionHost']
  computer: string
  rows: readonly Worktree[]
  /** The last accepted write its read came after. */
  writesSeen: number
}

function listedComputers(input: HomeProjectGroupsInput): Listed[] {
  return input.hosts.flatMap((host, hostIndex) => {
    const info = input.worktreeInfo[host.id]
    const own: Listed = {
      hostId: host.id,
      hostIndex,
      computer: host.name,
      rows: info?.rows ?? [],
      writesSeen: info?.writesSeen ?? 0
    }
    const relayed = (info?.relayedRows ?? []).map((relay): Listed => ({
      hostId: host.id,
      hostIndex,
      executionHost: relay.host,
      computer: relay.host.label,
      rows: relay.rows,
      writesSeen: info?.writesSeen ?? 0
    }))
    return [own, ...relayed]
  })
}

/** Every project with a workspace on a computer Home reads, like the desktop's sidebar. */
export function homeProjectGroups(input: HomeProjectGroupsInput): HomeProjectGroups {
  const sections = new Map<string, HomeProjectSection>()
  const computers = new Set<string>()
  for (const listed of listedComputers(input)) {
    const catalog = input.catalogs[listed.hostId]
    // A relayed host's repo ids are its own, so they scope apart, as its agents do.
    const scope = listed.executionHost
      ? `${listed.hostId}:${listed.executionHost.id}`
      : listed.hostId
    const deletes = input.deletes?.get(listed.hostId)
    for (const row of listed.rows) {
      // A bot's home lists as the bot, in Bots.
      if (row.isArchived === true || row.botHome === true) {
        continue
      }
      const identity = getWorktreeRowIdentity(row)
      const deleteMark = deletes?.get(identity)
      // Accepted, and this read came before: the host has let it go.
      if (deleteMark !== undefined && deleteMark !== Infinity && deleteMark > listed.writesSeen) {
        continue
      }
      if (!listed.executionHost && catalog?.repoMap.get(row.repoId)?.hiddenAt !== undefined) {
        continue
      }
      // A workspace outside any repo is its own section rather than one shared blank repo.
      const place = row.repoId
        ? computerProjectPlace(scope, row.repoId, row.repo || row.displayName, catalog)
        : { key: `${scope}|workspace:${row.worktreeId}`, label: row.displayName || row.repo }
      const status = hasWorktreeAgentState(row) ? getWorktreeDotStatus(row) : null
      const item: HomeWorkspaceRow = {
        key: `${listed.hostId}|${identity}`,
        hostId: listed.hostId,
        ...(listed.executionHost ? { executionHost: listed.executionHost } : {}),
        computer: listed.computer,
        row,
        status,
        needsYou: isNeedsYou(status),
        working: isWorking(status),
        activityAt: rowActivityAt(row),
        ...(deleteMark === Infinity ? { deleting: true as const } : {})
      }
      computers.add(scope)
      const repoRank = listed.executionHost ? undefined : catalog?.repoRank?.get(row.repoId)
      const rank = repoRank === undefined ? null : listed.hostIndex * HOST_RANK_STRIDE + repoRank
      const section = sections.get(place.key)
      if (!section) {
        sections.set(place.key, {
          key: place.key,
          label: place.label,
          rows: [item],
          needsYouCount: Number(item.needsYou),
          workingCount: Number(item.working),
          activityAt: item.activityAt,
          rank
        })
        continue
      }
      section.rows.push(item)
      section.needsYouCount += Number(item.needsYou)
      section.workingCount += Number(item.working)
      section.activityAt = Math.max(section.activityAt, item.activityAt)
      if (rank !== null && (section.rank === null || rank < section.rank)) {
        section.rank = rank
      }
    }
  }
  return {
    sections: [...sections.values()]
      .map((section) => ({ ...section, rows: [...section.rows].sort(compareHomeWorkspaceRows) }))
      .sort(compareHomeProjectSections),
    computerCount: computers.size
  }
}
