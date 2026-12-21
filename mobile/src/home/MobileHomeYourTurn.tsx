import { memo, useCallback } from 'react'
import { View } from 'react-native'
import type { AgentListRow } from '../agents/agent-list-rows'
import { MobileAgentListRows, type AgentListRowHandlers } from '../agents/MobileAgentListRows'
import { useNeedsYouAnswer } from '../bots/items/MobileBotNeedsYouAnswers'
import {
  useNeedsYouAnswersOwner,
  useNeedsYouUnanswered
} from '../bots/items/needs-you-held-answers'
import type { ToastContent } from '../components/feedback/toast-content'
import type { HostProfile } from '../host-catalog/host-profile'
import { useMobileTranslation } from '../i18n/use-mobile-translation'
import { spacing } from '../theme/mobile-theme'
import { themedStyleSheet, useThemedStyles } from '../theme/themed-styles'
import type { HomeWorkflowRun } from '../workflows/use-home-workflow-runs'
import { areStructurallyEqual } from '../worktree/catalog/structural-equality'
import { MobileHomeSectionHeading } from './MobileHomeSectionHeading'
import { MobileHomeYourTurnAgentCard, MobileHomeYourTurnRunCard } from './MobileHomeYourTurnCard'

// Enough to act on from Activity; the Workflows and Workspaces tabs list the rest.
const RUNS_SHOWN = 3
const AGENT_CARDS_SHOWN = 2
// Past the cards, a waiting agent takes a row, so a busy turn can't push the rest off screen.
const AGENT_ROWS_SHOWN = 4

export const isWorkflowRunAsking = (run: HomeWorkflowRun): boolean =>
  run.status === 'waiting' || run.pendingCount > 0

const answerKey = (row: AgentListRow): string => `home-agent:${row.key}`

/** Activity's «Your turn»: agents and workflow runs waiting on the user, across computers. The
 *  first are cards whose questions and approvals answer in place when the host can bind them. */
export const MobileHomeYourTurn = memo(function MobileHomeYourTurn(props: {
  /** Runs at «Your turn», newest first. */
  asks: readonly HomeWorkflowRun[]
  /** Agents needing the user, in Home's order. */
  agents: readonly AgentListRow[]
  /** Paired computers in Home's order; with more than one, each card names its own. */
  hosts: readonly HostProfile[]
  now: number
  handlers: AgentListRowHandlers
  /** Activity is the shown tab: answers held behind their Undo go when it stops showing. */
  showing: boolean
  showToast: (toast: string | ToastContent) => void
  onOpenWorkflows: () => void
  onSeeAllAgents: () => void
}) {
  const t = useMobileTranslation()
  const styles = useThemedStyles(stylesSheet)
  const { showToast } = props
  const ownerToast = useCallback((message: string) => showToast(message), [showToast])
  useNeedsYouAnswersOwner(props.showing, ownerToast)
  const hold = useNeedsYouAnswer(showToast)
  const unanswered = useNeedsYouUnanswered(props.agents, answerKey)
  const several = props.hosts.length > 1
  const hostName = new Map(props.hosts.map((host) => [host.id, host.name]))
  const runs = props.asks.slice(0, RUNS_SHOWN)
  const cards = unanswered.slice(0, AGENT_CARDS_SHOWN)
  const rows = unanswered.slice(AGENT_CARDS_SHOWN, AGENT_CARDS_SHOWN + AGENT_ROWS_SHOWN)
  const more =
    unanswered.length > cards.length + rows.length
      ? { label: t('home.activeAgents.seeAll', 'See all agents'), onPress: props.onSeeAllAgents }
      : props.asks.length > runs.length
        ? { label: t('home.workflows.open', 'Open Workflows'), onPress: props.onOpenWorkflows }
        : undefined
  const count = props.asks.length + unanswered.length
  if (count === 0) {
    return null
  }
  return (
    <>
      <MobileHomeSectionHeading
        flush
        title={t('home.yourTurn.title', 'Your turn')}
        count={count}
        aside={more?.label}
        onAsidePress={more?.onPress}
        first
      />
      <View style={styles.cards}>
        {cards.map((row) => (
          <MobileHomeYourTurnAgentCard
            key={row.key}
            row={row}
            hostName={several ? (hostName.get(row.hostId) ?? null) : null}
            answer={hold(answerKey(row))}
            onOpen={props.handlers.onOpen}
          />
        ))}
        {runs.map((run) => (
          <MobileHomeYourTurnRunCard
            key={`${run.hostId}:${run.id}`}
            run={run}
            hostName={several ? (hostName.get(run.hostId) ?? null) : null}
            onOpen={props.onOpenWorkflows}
          />
        ))}
        {rows.length > 0 ? (
          <MobileAgentListRows
            rows={rows}
            footer="workspace"
            inlinePlace
            nameDesktop={several}
            hosts={props.hosts}
            handlers={props.handlers}
          />
        ) : null}
      </View>
    </>
  )
}, areStructurallyEqual)

const stylesSheet = themedStyleSheet(() => ({
  cards: { gap: spacing.md }
}))
