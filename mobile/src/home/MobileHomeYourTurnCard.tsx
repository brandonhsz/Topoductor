import { memo, type ReactNode } from 'react'
import { Alert, Pressable, StyleSheet, Text, View } from 'react-native'
import { ShieldAlert, Workflow } from 'lucide-react-native'
import { formatAgentTypeLabel } from '../../../src/shared/agent-status/presentation/agent-type-label'
import { isCommandToolName } from '../../../src/shared/native-chat/tools/native-chat-tool-activity'
import { parseTopoSessionAddress } from '../../../src/shared/agent-session/identity/topo-session-address'
import { AgentRelativeTime } from '../agents/presentation/AgentRelativeTime'
import { agentListPreview } from '../agents/agent-list-row-text'
import type { AgentListRow } from '../agents/agent-list-rows'
import { MobileBotAvatar } from '../bots/avatars/MobileBotAvatar'
import { mobileBotAvatarSource } from '../bots/host-bot-row-facts'
import { hostBotsKey } from '../bots/core/host-bots-read'
import { ChatAskAnswers, resolveChatAsk } from '../bots/items/MobileBotNeedsYouAnswers'
import { NeedsYouButtons } from '../bots/items/MobileBotNeedsYouChips'
import type { NeedsYouAnswer } from '../bots/items/needs-you-held-answers'
import { useWaitingChatRequest } from '../bots/items/waiting-chat-current-request'
import { HostStatusGatesContext } from '../components/host-connection/host-protocol-gates-context'
import { MobileAgentIcon } from '../components/icons/MobileAgentIcon'
import { useMobileTranslation } from '../i18n/use-mobile-translation'
import { radii, spacing, type } from '../theme/mobile-theme'
import { themedStyleSheet, useThemedStyles } from '../theme/themed-styles'
import { useMobileColors } from '../theme/use-mobile-color-scheme'
import { useHostClient } from '../transport/connection/host-client-hooks'
import { useHostStatusGates } from '../transport/connection/host-status-gates'
import type { RpcClient } from '../transport/rpc/rpc-client-contract'
import type { HomeWorkflowRun } from '../workflows/use-home-workflow-runs'
import { workflowStatusLabel, workspaceName } from '../workflows/workflow-run-presentation'

const AVATAR_SIZE = 36

/** The structured session an agent row answers through; a relayed host's sessions open where they run. */
function inlineSessionId(row: AgentListRow): string | null {
  if (row.offline || row.entry.executionHost) {
    return null
  }
  const { agent } = row.entry
  return agent.topoSessionId ?? parseTopoSessionAddress(agent.address) ?? null
}

/** The command a waiting tool would run, as the card's inset shows it. */
function waitingCommand(row: AgentListRow): string | null {
  const { toolName, toolInput } = row.entry.agent
  if (!toolName || !toolInput || !isCommandToolName(toolName)) {
    return null
  }
  try {
    const parsed: unknown = JSON.parse(toolInput)
    if (parsed && typeof parsed === 'object' && 'command' in parsed) {
      const command = parsed.command
      return typeof command === 'string' ? command : null
    }
  } catch {
    // A bare command line, not JSON.
  }
  return toolInput
}

/** Activity's «Your turn» card for an agent: its ask, answered in place when the host can bind it, else opened. */
export const MobileHomeYourTurnAgentCard = memo(function MobileHomeYourTurnAgentCard(props: {
  row: AgentListRow
  /** Named when several computers are paired. */
  hostName: string | null
  answer: NeedsYouAnswer
  onOpen: (row: AgentListRow) => void
}) {
  const sessionId = inlineSessionId(props.row)
  return sessionId ? (
    <HostGates hostId={props.row.hostId}>
      {(client) => <AgentCardBody {...props} sessionId={sessionId} client={client} />}
    </HostGates>
  ) : (
    <AgentCardBody {...props} sessionId={null} client={null} />
  )
})

/** The host's capabilities around one card, as a host route provides them, so its answers bind correctly. */
function HostGates(props: { hostId: string; children: (client: RpcClient | null) => ReactNode }) {
  const { client, state } = useHostClient(props.hostId)
  const gates = useHostStatusGates({ hostId: props.hostId, client, connState: state })
  return (
    <HostStatusGatesContext value={gates}>
      {props.children(state === 'connected' ? client : null)}
    </HostStatusGatesContext>
  )
}

function AgentCardBody(props: {
  row: AgentListRow
  hostName: string | null
  answer: NeedsYouAnswer
  onOpen: (row: AgentListRow) => void
  sessionId: string | null
  client: RpcClient | null
}) {
  const t = useMobileTranslation()
  const styles = useThemedStyles(stylesSheet)
  const { row } = props
  const { agent } = row.entry
  const request = useWaitingChatRequest(props.client, props.sessionId ?? '')
  const resolved = props.sessionId ? resolveChatAsk(request, t) : null
  const permission = row.dotState === 'permission'
  const approval = resolved ? resolved.kind === 'approval' : permission
  const open = () => {
    if (row.offline) {
      Alert.alert(
        t('agents.list.offlineTitle', '{{desktop}} is offline', { desktop: props.hostName ?? '' }),
        t('agents.list.offlineMessage', 'Reconnect it to open this agent.')
      )
      return
    }
    props.onOpen(row)
  }
  const meta = [
    formatAgentTypeLabel(agent.agentType),
    row.entry.workspaceName,
    row.entry.executionHost?.label,
    props.hostName
  ]
    .filter(Boolean)
    .join(' · ')
  const command = resolved ? null : waitingCommand(row)
  const preview = resolved?.line || (command ? '' : agentListPreview(agent, 'needs-you', row.title))
  const headline = approval
    ? t('home.yourTurn.wantsToRun', 'Wants your approval')
    : t('home.yourTurn.asks', 'Asks you')
  return (
    <View style={[styles.card, styles.cardNeedsYou]}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={[row.title, headline, preview, meta].filter(Boolean).join(', ')}
        onPress={open}
        style={({ pressed }) => [styles.head, pressed && styles.pressed]}
      >
        <CardAvatar row={row} approval={approval} />
        <View style={styles.headText}>
          <Text style={styles.title} numberOfLines={1}>
            {row.title}
          </Text>
          <Text style={styles.meta} numberOfLines={1}>
            {meta}
            {row.timeAt > 0 ? ' · ' : ''}
            {row.timeAt > 0 ? <AgentRelativeTime at={row.timeAt} style={styles.meta} /> : null}
          </Text>
        </View>
      </Pressable>
      {preview ? (
        <Text style={styles.body} numberOfLines={4}>
          {preview}
        </Text>
      ) : null}
      {command ? (
        <View style={styles.command}>
          <Text style={styles.commandText} numberOfLines={3}>
            <Text style={styles.commandPrompt}>{'$ '}</Text>
            {command}
          </Text>
        </View>
      ) : null}
      {resolved && props.sessionId ? (
        <ChatAskAnswers
          sessionId={props.sessionId}
          request={request}
          summaryShownInRow
          variant="buttons"
          title={row.title}
          client={props.client}
          disabled={row.offline}
          answer={props.answer}
          onOpen={open}
        />
      ) : (
        <NeedsYouButtons
          buttons={[
            {
              key: 'open',
              kind: 'primary',
              label: approval
                ? t('home.yourTurn.review', 'Review')
                : t('home.yourTurn.reply', 'Reply'),
              onPress: open
            }
          ]}
          disabled={row.offline}
        />
      )}
    </View>
  )
}

function CardAvatar(props: { row: AgentListRow; approval: boolean }) {
  const styles = useThemedStyles(stylesSheet)
  const colors = useMobileColors()
  const { row } = props
  const { agent } = row.entry
  return (
    <View style={styles.avatar}>
      {row.entry.bot ? (
        <MobileBotAvatar
          avatar={mobileBotAvatarSource(
            row.entry.bot,
            hostBotsKey(row.hostId, row.entry.executionHost?.id)
          )}
          size={AVATAR_SIZE - 6}
          circular
        />
      ) : props.approval ? (
        <ShieldAlert size={18} color={colors.agentQuestion} strokeWidth={2} />
      ) : agent.agentType ? (
        <MobileAgentIcon agentId={agent.agentType} size={20} />
      ) : (
        <ShieldAlert size={18} color={colors.agentQuestion} strokeWidth={2} />
      )}
    </View>
  )
}

/** A workflow run at «Your turn»: its decision is answered on its own page. */
export const MobileHomeYourTurnRunCard = memo(function MobileHomeYourTurnRunCard(props: {
  run: HomeWorkflowRun
  hostName: string | null
  onOpen: () => void
}) {
  const t = useMobileTranslation()
  const styles = useThemedStyles(stylesSheet)
  const colors = useMobileColors()
  const { run } = props
  const title = run.flowName || t('home.workflows.untitled', 'Workflow')
  const meta = [
    run.worktreeId ? workspaceName(run.worktreeId) : null,
    workflowStatusLabel(run.status, run.pendingCount, t),
    props.hostName
  ]
    .filter(Boolean)
    .join(' · ')
  return (
    <View style={[styles.card, styles.cardNeedsYou]}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={[title, meta].join(', ')}
        onPress={props.onOpen}
        style={({ pressed }) => [styles.head, pressed && styles.pressed]}
      >
        <View style={styles.avatar}>
          <Workflow size={18} color={colors.agentQuestion} strokeWidth={2} />
        </View>
        <View style={styles.headText}>
          <Text style={styles.title} numberOfLines={1}>
            {title}
          </Text>
          <Text style={styles.meta} numberOfLines={1}>
            {meta}
          </Text>
        </View>
      </Pressable>
      <NeedsYouButtons
        buttons={[
          {
            key: 'open',
            kind: 'primary',
            label: t('home.yourTurn.decide', 'Decide'),
            onPress: props.onOpen
          }
        ]}
      />
    </View>
  )
})

const stylesSheet = themedStyleSheet((colors) => ({
  card: {
    backgroundColor: colors.sheetGroup,
    borderRadius: radii.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.borderSubtle,
    padding: spacing.md,
    paddingTop: spacing.sm,
    gap: spacing.sm
  },
  // What waits on you wears the needs-you hue at its edge, as the desktop's question state does.
  cardNeedsYou: { borderWidth: 1, borderColor: colors.agentQuestionTint },
  head: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingTop: spacing.xs,
    borderRadius: radii.control
  },
  pressed: { opacity: 0.7 },
  avatar: {
    width: AVATAR_SIZE,
    height: AVATAR_SIZE,
    borderRadius: radii.pill,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.agentQuestionTint,
    borderWidth: 1.5,
    borderColor: colors.agentQuestion,
    overflow: 'hidden'
  },
  headText: { flex: 1, minWidth: 0, gap: 1 },
  title: { ...type.rowTitle, fontWeight: '600', color: colors.textPrimary },
  meta: { ...type.meta, color: colors.textMuted },
  body: { ...type.body, color: colors.textPrimary },
  command: {
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.md,
    borderRadius: radii.control,
    backgroundColor: colors.answerCardInset,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.borderSubtle
  },
  commandText: { ...type.codeDense, color: colors.textPrimary },
  commandPrompt: { color: colors.accent }
}))
