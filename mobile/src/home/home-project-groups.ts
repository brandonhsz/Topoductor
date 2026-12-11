// Activity's Project sections: each computer's agents, workflow runs and bots under the desktop's project.
import { getRepoIdFromWorktreeId } from '../../../src/shared/worktree/id'
import { rowNeedsYou, type AgentListRow } from '../agents/agent-list-rows'
import type { HomeWorkflowRun } from '../workflows/use-home-workflow-runs'
import { workspaceName } from '../workflows/workflow-run-presentation'
import {
  agentProjectPlace,
  computerProjectPlace,
  type ComputerProjectCatalog,
  type ComputerProjectPlace
} from '../worktree/project-sections/computer-project-place'
import type { HomeBotRow } from './bots/home-bot-rows'

export type HomeProjectSectionKind = 'project' | 'bots' | 'other'

export type HomeProjectSection = {
  key: string
  kind: HomeProjectSectionKind
  /** The project's name; empty for the bots and other sections, which the list names. */
  label: string
  /** Workflow runs at «Your turn». */
  asks: HomeWorkflowRun[]
  /** Agents needing the user first, then working ones. */
  agents: AgentListRow[]
  /** Workflow runs still running. */
  runs: HomeWorkflowRun[]
  bots: HomeBotRow[]
  needsYou: boolean
  activityAt: number
}

export type HomeProjectGroupsInput = {
  /** Active agents in Home's order: needing the user, then working. */
  agents: readonly AgentListRow[]
  workflowRuns: readonly HomeWorkflowRun[]
  bots: readonly HomeBotRow[]
  /** Each paired computer's catalog; absent until it answers. */
  catalogs: Readonly<Record<string, ComputerProjectCatalog | undefined>>
  /** A repo's name from its computer's rows, for a computer whose catalog hasn't answered. */
  repoNameOf?: (hostId: string, repoId: string) => string | undefined
}

export const BOTS_SECTION_KEY = 'bots'
export const OTHER_SECTION_KEY = 'other'

const isRunActive = (run: HomeWorkflowRun): boolean =>
  run.status === 'running' || run.status === 'waiting' || run.pendingCount > 0
const isRunAsking = (run: HomeWorkflowRun): boolean =>
  run.status === 'waiting' || run.pendingCount > 0

/** Sections needing the user first, then the most recent; label and key keep equal ones in place. */
export function compareHomeProjectSections(a: HomeProjectSection, b: HomeProjectSection): number {
  return (
    Number(b.needsYou) - Number(a.needsYou) ||
    b.activityAt - a.activityAt ||
    a.label.localeCompare(b.label) ||
    (a.key < b.key ? -1 : a.key > b.key ? 1 : 0)
  )
}

/** Activity's sections: only projects with something going on, plus bots and runs without a workspace. */
export function homeProjectGroups(input: HomeProjectGroupsInput): HomeProjectSection[] {
  const sections = new Map<string, HomeProjectSection>()
  const sectionAt = (
    kind: HomeProjectSectionKind,
    place: Pick<ComputerProjectPlace, 'key' | 'label'>
  ): HomeProjectSection => {
    let section = sections.get(place.key)
    if (!section) {
      section = {
        key: place.key,
        kind,
        label: place.label,
        asks: [],
        agents: [],
        runs: [],
        bots: [],
        needsYou: false,
        activityAt: 0
      }
      sections.set(place.key, section)
    }
    return section
  }
  const touch = (section: HomeProjectSection, at: number, needsYou: boolean) => {
    section.activityAt = Math.max(section.activityAt, at)
    section.needsYou ||= needsYou
  }
  // A bot's own chats are its row in the bots section, where its computer lists it.
  const botHosts = new Set(input.bots.map((row) => row.pairedHostId))
  for (const row of input.agents) {
    const { entry } = row
    const section =
      entry.bot && botHosts.has(row.hostId)
        ? null
        : entry.bot
          ? sectionAt('bots', { key: BOTS_SECTION_KEY, label: '' })
          : sectionAt('project', agentProjectPlace(row.hostId, entry, input.catalogs[row.hostId]))
    if (section) {
      section.agents.push(row)
      touch(section, row.timeAt, rowNeedsYou(row))
    }
  }
  for (const run of input.workflowRuns) {
    if (!isRunActive(run)) {
      continue
    }
    const repoId = getRepoIdFromWorktreeId(run.worktreeId)
    const fallback = input.repoNameOf?.(run.hostId, repoId) || workspaceName(run.worktreeId)
    const section = run.worktreeId
      ? sectionAt(
          'project',
          computerProjectPlace(run.hostId, repoId, fallback, input.catalogs[run.hostId])
        )
      : sectionAt('other', { key: OTHER_SECTION_KEY, label: '' })
    const asking = isRunAsking(run)
    ;(asking ? section.asks : section.runs).push(run)
    touch(section, run.updatedAt, asking)
  }
  for (const row of input.bots) {
    const section = sectionAt('bots', { key: BOTS_SECTION_KEY, label: '' })
    section.bots.push(row)
    touch(section, row.activityAt, row.needsYou > 0)
  }
  const newestRunFirst = (a: HomeWorkflowRun, b: HomeWorkflowRun) => b.updatedAt - a.updatedAt
  return [...sections.values()]
    .map((section) => ({
      ...section,
      asks: [...section.asks].sort(newestRunFirst),
      runs: [...section.runs].sort(newestRunFirst)
    }))
    .sort(compareHomeProjectSections)
}
