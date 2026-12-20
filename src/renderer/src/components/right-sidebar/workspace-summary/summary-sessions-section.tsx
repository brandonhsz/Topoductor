import type React from 'react'
import { History, LoaderCircle } from 'lucide-react'
import { AgentIcon } from '@/components/agent/icons/AgentIcon'
import { AgentStateDot, type AgentDotState } from '@/components/agent/status/AgentStateDot'
import { useTranslate } from '@/i18n/use-translate'
import type { AiVaultSession } from '../../../../../shared/ai-vault/contracts/ai-vault-types'
import { agentLabel } from '../../../../../shared/ai-vault/session-display/ai-vault-session-filters'
import { SessionTime } from '../ai-vault/session-list/ai-vault-session-time'
import { useAiVaultSessionDisplayTitle } from '../ai-vault/session-list/use-ai-vault-session-display-title'
import type { WorkspaceSummarySessions } from './use-workspace-summary-sessions'
import { SummaryMoreLink, SummaryNotice, SummarySection } from './summary-section'

function SessionRow({
  session,
  liveState,
  onOpen
}: {
  session: AiVaultSession
  liveState: AgentDotState | null
  onOpen: (session: AiVaultSession) => void
}): React.JSX.Element {
  const { title } = useAiVaultSessionDisplayTitle(session)
  const agent = agentLabel(session.agent)
  return (
    <button
      type="button"
      onClick={() => onOpen(session)}
      className="flex h-7 w-full min-w-0 cursor-pointer items-center gap-2 rounded-md px-1 text-left text-[13px] transition-colors outline-none hover:bg-sidebar-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
    >
      <span className="flex size-4 shrink-0 items-center justify-center text-muted-foreground">
        <AgentIcon agent={session.agent} size={14} />
      </span>
      <span className="flex min-w-0 flex-1 items-center gap-1.5">
        <span className="shrink-0 font-medium text-foreground">{agent}</span>
        <span aria-hidden className="shrink-0 text-muted-foreground">
          ·
        </span>
        <span className="min-w-0 truncate text-muted-foreground" title={title}>
          {title}
        </span>
        {liveState && liveState !== 'done' ? <AgentStateDot state={liveState} /> : null}
      </span>
      <SessionTime value={session.updatedAt ?? session.modifiedAt} className="tabular-nums" />
    </button>
  )
}

export function SummarySessionsSection({
  sessions,
  getLiveState,
  onOpenSession,
  onShowHistory
}: {
  sessions: WorkspaceSummarySessions
  getLiveState: (session: AiVaultSession) => AgentDotState | null
  onOpenSession: (session: AiVaultSession) => void
  onShowHistory: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const { sessions: rows, total, loading, error } = sessions
  const showHistory = {
    label: t('workspaceSummary.sessions.openHistory', 'Open session history'),
    icon: <History />,
    onClick: onShowHistory
  }
  return (
    <SummarySection
      title={t('workspaceSummary.sessions.title', 'Sessions')}
      meta={total > 0 ? String(total) : null}
      testId="workspace-summary-sessions"
    >
      {rows.length > 0 && (
        <div className="-mx-1 flex flex-col">
          {rows.map((session) => (
            <SessionRow
              key={session.id}
              session={session}
              liveState={getLiveState(session)}
              onOpen={onOpenSession}
            />
          ))}
        </div>
      )}
      {total > rows.length && (
        <SummaryMoreLink
          label={t('workspaceSummary.sessions.more', 'Show all {{count}} sessions', {
            count: total
          })}
          onClick={onShowHistory}
        />
      )}
      {rows.length === 0 && loading && (
        <SummaryNotice icon={<LoaderCircle className="animate-spin motion-reduce:animate-none" />}>
          {t('workspaceSummary.sessions.loading', 'Reading session history…')}
        </SummaryNotice>
      )}
      {rows.length === 0 && !loading && error && (
        <SummaryNotice tone="error" action={showHistory}>
          {error}
        </SummaryNotice>
      )}
      {rows.length === 0 && !loading && !error && (
        <SummaryNotice action={showHistory}>
          {t('workspaceSummary.sessions.empty', 'No agent sessions in this workspace yet.')}
        </SummaryNotice>
      )}
    </SummarySection>
  )
}
