import { Check, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { SettingsInsetGroup } from '@/components/bots/settings-view/BotSettingsRows'
import { useTranslate } from '@/i18n/use-translate'
import type { BrainProposal } from '../../../../../shared/brain/brain-types'
import { brainScopeLabel } from './brain-scope-label'

/** What agents proposed to remember; nothing is saved until the owner approves it. */
export function BrainInboxList({
  proposals,
  busy,
  onDecide
}: {
  proposals: readonly BrainProposal[]
  busy: boolean
  onDecide: (proposal: BrainProposal, decision: 'approve' | 'reject') => void
}): React.JSX.Element | null {
  const t = useTranslate()
  if (proposals.length === 0) {
    return null
  }
  const approveLabel = t('settings.brain.approve', 'Approve')
  const rejectLabel = t('settings.brain.reject', 'Reject')
  return (
    <SettingsInsetGroup
      title={
        <span className="inline-flex items-center gap-1.5">
          {t('settings.brain.inboxTitle', 'Waiting for you')}
          <span className="rounded-full bg-foreground/[0.08] px-1.5 py-px text-3xs font-medium tabular-nums">
            {proposals.length}
          </span>
        </span>
      }
    >
      {proposals.map((proposal) => (
        <div key={proposal.id} data-inset-row="" className="flex gap-3 px-3 py-2.5">
          <div className="min-w-0 flex-1">
            <p className="text-[13px] font-medium text-foreground">{proposal.title}</p>
            <p className="mt-0.5 line-clamp-4 text-xs whitespace-pre-wrap text-muted-foreground">
              {proposal.body}
            </p>
            <p className="mt-1 truncate text-2xs text-muted-foreground">
              {[
                brainScopeLabel(proposal.scope, t),
                proposal.pageId ? t('settings.brain.editsPage', 'Rewrites a page') : null,
                proposal.reason || null
              ]
                .filter(Boolean)
                .join(' · ')}
            </p>
          </div>
          <div className="flex shrink-0 items-start gap-1">
            <Button
              type="button"
              size="xs"
              variant="ghost"
              disabled={busy}
              aria-label={`${rejectLabel}: ${proposal.title}`}
              onClick={() => onDecide(proposal, 'reject')}
            >
              <X className="size-3" />
              {rejectLabel}
            </Button>
            <Button
              type="button"
              size="xs"
              disabled={busy}
              aria-label={`${approveLabel}: ${proposal.title}`}
              onClick={() => onDecide(proposal, 'approve')}
            >
              <Check className="size-3" />
              {approveLabel}
            </Button>
          </div>
        </div>
      ))}
    </SettingsInsetGroup>
  )
}
