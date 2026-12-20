import type React from 'react'
import {
  CircleCheck,
  CircleX,
  GitBranch,
  GitPullRequest,
  GitPullRequestCreate,
  LoaderCircle,
  MessageSquare
} from 'lucide-react'
import { cn } from '@/lib/class-names'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import { prStateColor } from '../checks-panel/presentation/check-presentation'
import type { HostedReviewState } from '../../../../../shared/source-control/hosted-review/hosted-review-contracts'
import type { SummaryChecks, SummaryReview, SummaryReviewSection } from './workspace-summary-model'
import { SummaryNotice, SummarySection } from './summary-section'

function reviewStateLabel(state: HostedReviewState, t: Translate): string {
  switch (state) {
    case 'draft':
      return t('workspaceSummary.review.state.draft', 'Draft')
    case 'open':
      return t('workspaceSummary.review.state.open', 'Open')
    case 'merged':
      return t('workspaceSummary.review.state.merged', 'Merged')
    case 'closed':
      return t('workspaceSummary.review.state.closed', 'Closed')
  }
}

const STATE_ICON_COLOR: Record<HostedReviewState, string> = {
  open: 'text-status-success',
  draft: 'text-muted-foreground',
  merged: 'text-purple-600 dark:text-purple-500',
  closed: 'text-destructive'
}

function CheckStat({
  icon,
  className,
  children
}: {
  icon: React.ReactNode
  className?: string
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <span className="flex min-w-0 items-center gap-1">
      <span className={cn('flex shrink-0 [&_svg]:size-3.5', className)}>{icon}</span>
      <span className="truncate">{children}</span>
    </span>
  )
}

function ReviewChecks({ checks, t }: { checks: SummaryChecks; t: Translate }) {
  if (checks.kind === 'none') {
    return <span>{t('workspaceSummary.review.checks.none', 'No checks')}</span>
  }
  if (checks.kind === 'outcome') {
    if (checks.outcome === 'success') {
      return (
        <CheckStat icon={<CircleCheck />} className="text-status-success">
          {t('workspaceSummary.review.checks.passing', 'Checks passing')}
        </CheckStat>
      )
    }
    if (checks.outcome === 'failure') {
      return (
        <CheckStat icon={<CircleX />} className="text-destructive">
          {t('workspaceSummary.review.checks.failing', 'Checks failing')}
        </CheckStat>
      )
    }
    return (
      <CheckStat icon={<LoaderCircle />} className="text-status-warning-text">
        {t('workspaceSummary.review.checks.pending', 'Checks running')}
      </CheckStat>
    )
  }
  return (
    <>
      {checks.passed > 0 && (
        <CheckStat icon={<CircleCheck />} className="text-status-success">
          {t('workspaceSummary.review.checks.passed', '{{count}} passed', { count: checks.passed })}
        </CheckStat>
      )}
      {checks.pending > 0 && (
        <CheckStat icon={<LoaderCircle />} className="text-status-warning-text">
          {t('workspaceSummary.review.checks.running', '{{count}} running', {
            count: checks.pending
          })}
        </CheckStat>
      )}
      {checks.failed > 0 && (
        <CheckStat icon={<CircleX />} className="text-destructive">
          {t('workspaceSummary.review.checks.failed', '{{count}} failed', { count: checks.failed })}
        </CheckStat>
      )}
    </>
  )
}

/** Holds the card's place while there is no review to show, so the section keeps its shape. */
function ReviewSlot({ children }: { children: React.ReactNode }): React.JSX.Element {
  return <div className="rounded-lg border border-dashed border-border px-2 py-2.5">{children}</div>
}

function ReviewCard({
  review,
  onOpen
}: {
  review: SummaryReview
  onOpen: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const number = `${review.label === 'MR' ? '!' : '#'}${review.number}`
  return (
    <button
      type="button"
      onClick={onOpen}
      className="group/review flex w-full min-w-0 cursor-pointer flex-col gap-2 rounded-lg border border-border bg-card px-3 py-2.5 text-left shadow-xs transition-colors outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
      aria-label={t('workspaceSummary.review.openChecks', '{{review}} {{number}}: {{title}}', {
        review: review.label,
        number,
        title: review.title
      })}
    >
      <span className="flex min-w-0 items-start gap-2">
        <GitPullRequest
          className={cn(
            'mt-0.5 size-4 shrink-0',
            review.state ? STATE_ICON_COLOR[review.state] : 'text-muted-foreground'
          )}
        />
        <span className="line-clamp-2 min-w-0 flex-1 text-[13px] leading-5 font-semibold text-card-foreground [overflow-wrap:anywhere]">
          {review.title}
          <span className="ml-1.5 font-medium text-muted-foreground tabular-nums">{number}</span>
        </span>
        {review.state ? (
          // Same state pill as the Checks panel's review header.
          <span
            className={cn(
              'mt-px shrink-0 rounded-full border px-1.5 py-px text-2xs font-semibold',
              prStateColor(review.state)
            )}
          >
            {reviewStateLabel(review.state, t)}
          </span>
        ) : null}
      </span>
      <span className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 pl-6 text-xs text-muted-foreground">
        <ReviewChecks checks={review.checks} t={t} />
        {review.commentCount !== null && review.commentCount > 0 ? (
          <CheckStat icon={<MessageSquare />}>
            <span className="tabular-nums">{review.commentCount}</span>
            <span className="sr-only">
              {t('workspaceSummary.review.comments', '{{count}} comments', {
                count: review.commentCount,
                defaultValue_one: '{{count}} comment'
              })}
            </span>
          </CheckStat>
        ) : null}
      </span>
    </button>
  )
}

export function SummaryReviewSectionView({
  section,
  onShowChecks,
  onShowSourceControl
}: {
  section: SummaryReviewSection
  onShowChecks: () => void
  onShowSourceControl: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const title = t('workspaceSummary.review.title', 'Pull request')
  return (
    <SummarySection title={title} testId="workspace-summary-review">
      {section.kind === 'review' && <ReviewCard review={section.review} onOpen={onShowChecks} />}
      {section.kind !== 'review' && (
        <ReviewSlot>
          {section.kind === 'loading' && (
            <SummaryNotice
              icon={<LoaderCircle className="animate-spin motion-reduce:animate-none" />}
            >
              {t('workspaceSummary.review.loading', 'Looking up the pull request…')}
            </SummaryNotice>
          )}
          {section.kind === 'none' && (
            <SummaryNotice
              action={{
                label: t('workspaceSummary.review.create', 'Create PR'),
                icon: <GitPullRequestCreate />,
                onClick: onShowChecks
              }}
            >
              {t('workspaceSummary.review.none', 'No pull request for this branch.')}
            </SummaryNotice>
          )}
          {section.kind === 'unsupported' && (
            <SummaryNotice>
              {t(
                'workspaceSummary.review.unsupported',
                "Topo can't read reviews from this repository's host."
              )}
            </SummaryNotice>
          )}
          {section.kind === 'detached' && (
            <SummaryNotice
              action={{
                label: t('workspaceSummary.openSourceControl', 'Open Source Control'),
                icon: <GitBranch />,
                onClick: onShowSourceControl
              }}
            >
              {t('workspaceSummary.review.detached', 'Check out a branch to open a pull request.')}
            </SummaryNotice>
          )}
        </ReviewSlot>
      )}
    </SummarySection>
  )
}
