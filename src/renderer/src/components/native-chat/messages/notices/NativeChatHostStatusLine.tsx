import { AlertTriangle } from 'lucide-react'
import {
  AGENT_SESSION_HOST_STATUS_COPY as HOST_STATUS_COPY,
  type AgentSessionHostStatusPresentation
} from '../../../../../../shared/agent-session/view/agent-session-host-status-rows'
import { useTranslate, type Translate } from '@/i18n/use-translate'

function hostStatusText(presentation: AgentSessionHostStatusPresentation, t: Translate): string {
  switch (presentation) {
    case 'history-repaired':
      return t('components.native-chat.notices.historyRepaired', HOST_STATUS_COPY[presentation])
    case 'history-item-too-large':
      return t('components.native-chat.notices.historyItemTooLarge', HOST_STATUS_COPY[presentation])
    case 'continued-outside':
      return t('components.native-chat.notices.continuedOutside', HOST_STATUS_COPY[presentation])
    case 'continued-outside-rewound':
      return t(
        'components.native-chat.notices.continuedOutsideRewound',
        HOST_STATUS_COPY[presentation]
      )
    case 'antigravity-outdated':
      return t('components.native-chat.notices.antigravityOutdated', HOST_STATUS_COPY[presentation])
  }
}

export function NativeChatHostStatusLine({
  presentation,
  tone
}: {
  presentation: AgentSessionHostStatusPresentation
  tone?: string
}): React.JSX.Element {
  const t = useTranslate()
  if (tone === 'warning') {
    return (
      <div className="flex items-start gap-2 rounded-md border border-border bg-muted/20 p-3 text-sm text-chat-warning">
        <AlertTriangle aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
        <p className="min-w-0 flex-1 select-text whitespace-pre-wrap break-words [overflow-wrap:anywhere]">
          {hostStatusText(presentation, t)}
        </p>
      </div>
    )
  }
  // The look of any other host status line; only the words are the reader's.
  return (
    <p className="min-w-0 max-w-full select-text text-sm text-chat-foreground-faint [overflow-wrap:anywhere]">
      {hostStatusText(presentation, t)}
    </p>
  )
}
