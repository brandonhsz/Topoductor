import { Fragment, memo, type ReactNode } from 'react'
import { View } from 'react-native'
import { MobileAgentListRows, type AgentListRowHandlers } from '../agents/MobileAgentListRows'
import { ListRow } from '../components/list/ListGroup'
import type { HostProfile } from '../host-catalog/host-profile'
import { useMobileTranslation } from '../i18n/use-mobile-translation'
import { useThemedStyles } from '../theme/themed-styles'
import { useMobileColors } from '../theme/use-mobile-color-scheme'
import type { HomeWorkflowRun } from '../workflows/use-home-workflow-runs'
import {
  workflowStatusColor,
  workflowStatusLabel,
  workspaceName
} from '../workflows/workflow-run-presentation'
import { areStructurallyEqual } from '../worktree/catalog/structural-equality'
import type { HomeBotRow } from './bots/home-bot-rows'
import { MobileHomeBotRows } from './bots/MobileHomeBotRow'
import type { HomeProjectSection } from './home-project-groups'
import { homeListStylesSheet } from './home-list-styles'
import { homeSectionStylesSheet } from './more/home-section-styles'
import { MobileHomeSectionHeading } from './MobileHomeSectionHeading'

// Enough to act on in each project; the Agents, Workflows and Bots tabs list the rest.
const AGENTS_SHOWN = 3
const RUNS_SHOWN = 3
const BOTS_SHOWN = 3

/** One Activity project: its «Your turn» runs, its agents (needing you first), running runs and bots. */
export const MobileHomeProjectSection = memo(function MobileHomeProjectSection(props: {
  section: HomeProjectSection
  /** Paired computers in Home's order; with more than one, each row names its own. */
  hosts: readonly HostProfile[]
  now: number
  handlers: AgentListRowHandlers
  /** No section sits above it. */
  first: boolean
  onOpenWorkflows: () => void
  onOpenBot: (row: HomeBotRow) => void
  onSeeAllAgents: () => void
  onSeeAllBots: () => void
}) {
  const t = useMobileTranslation()
  const colors = useMobileColors()
  const listStyles = useThemedStyles(homeListStylesSheet)
  const dotStyles = useThemedStyles(homeSectionStylesSheet)
  const { section } = props
  const several = props.hosts.length > 1
  const hostName = new Map(props.hosts.map((host) => [host.id, host.name]))
  const runs = [...section.asks, ...section.runs]
  const shownRuns = runs.slice(0, RUNS_SHOWN)
  const shownAgents = section.agents.slice(0, AGENTS_SHOWN)
  const shownBots = section.bots.slice(0, BOTS_SHOWN)
  const more =
    runs.length > shownRuns.length
      ? { label: t('home.workflows.open', 'Open Workflows'), onPress: props.onOpenWorkflows }
      : section.agents.length > shownAgents.length
        ? { label: t('home.activeAgents.seeAll', 'See all agents'), onPress: props.onSeeAllAgents }
        : section.bots.length > shownBots.length
          ? { label: t('home.bots.seeAll', 'See all bots'), onPress: props.onSeeAllBots }
          : undefined
  const title =
    section.kind === 'bots'
      ? t('bots.section.title', 'Bots')
      : section.kind === 'other'
        ? t('home.projects.other', 'Other')
        : section.label
  const runRow = (run: HomeWorkflowRun) => (
    <ListRow
      key={`${run.hostId}:${run.id}`}
      title={run.flowName || t('home.workflows.untitled', 'Workflow')}
      subtitle={[
        run.worktreeId ? workspaceName(run.worktreeId) : null,
        workflowStatusLabel(run.status, run.pendingCount, t),
        several ? hostName.get(run.hostId) : null
      ]
        .filter(Boolean)
        .join(' · ')}
      leading={
        <View
          style={[
            dotStyles.dot,
            { backgroundColor: workflowStatusColor(run.status, run.pendingCount, colors) }
          ]}
        />
      }
      emphasis="content"
      navigates
      onPress={props.onOpenWorkflows}
    />
  )
  // Bot rows name their computer only when the section spans more than one.
  const botComputers = new Set(section.bots.map((row) => row.placeKey))
  const blocks: { key: string; node: ReactNode }[] = [
    ...shownRuns.map((run) => ({ key: `run:${run.hostId}:${run.id}`, node: runRow(run) })),
    ...(shownAgents.length > 0
      ? [
          {
            key: 'agents',
            node: (
              <MobileAgentListRows
                rows={shownAgents}
                footer="workspace"
                nameDesktop={several}
                hosts={props.hosts}
                now={props.now}
                handlers={props.handlers}
                staleStateEmpty
              />
            )
          }
        ]
      : []),
    ...(shownBots.length > 0
      ? [
          {
            key: 'bots',
            node: (
              <MobileHomeBotRows
                rows={shownBots}
                grouped
                nameComputer={
                  botComputers.size > 1 ? new Set(section.bots.map((row) => row.key)) : undefined
                }
                onOpen={props.onOpenBot}
              />
            )
          }
        ]
      : [])
  ]
  return (
    <>
      <MobileHomeSectionHeading
        title={title}
        count={
          section.asks.length + section.agents.length + section.runs.length + section.bots.length
        }
        aside={more?.label}
        onAsidePress={more?.onPress}
        first={props.first}
      />
      <View style={listStyles.group}>
        {blocks.map((block, index) => (
          <Fragment key={block.key}>
            {index > 0 ? <View style={listStyles.separator} /> : null}
            {block.node}
          </Fragment>
        ))}
      </View>
    </>
  )
}, areStructurallyEqual)
