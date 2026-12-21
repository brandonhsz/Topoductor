import type React from 'react'
import { GitBranch, GitCommitHorizontal, GitMerge } from 'lucide-react'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import type { SummaryBranch } from './workspace-summary-model'
import { SummarySection } from './summary-section'

function upstreamTitle(ahead: number, behind: number, t: Translate): string {
  const toPush = t('workspaceSummary.branch.ahead', '{{count}} commits to push', {
    count: ahead,
    defaultValue_one: '{{count}} commit to push'
  })
  const toPull = t('workspaceSummary.branch.behind', '{{count}} commits to pull', {
    count: behind,
    defaultValue_one: '{{count}} commit to pull'
  })
  return `${toPush} · ${toPull}`
}

function UpstreamStat({ upstream }: { upstream: SummaryBranch['upstream'] }) {
  const t = useTranslate()
  if (upstream === null) {
    return null
  }
  if (upstream === 'unpublished') {
    return (
      <span className="ml-auto shrink-0 text-xs text-muted-foreground">
        {t('workspaceSummary.branch.unpublished', 'Not published')}
      </span>
    )
  }
  const title = upstreamTitle(upstream.ahead, upstream.behind, t)
  // Focusable so keyboard users can open the same explanation pointer users get.
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span
          tabIndex={0}
          aria-label={title}
          className="ml-auto shrink-0 rounded-sm text-xs text-muted-foreground tabular-nums outline-none focus-visible:ring-1 focus-visible:ring-ring"
        >
          ↑{upstream.ahead} ↓{upstream.behind}
        </span>
      </TooltipTrigger>
      <TooltipContent side="top" sideOffset={4}>
        {title}
      </TooltipContent>
    </Tooltip>
  )
}

function BranchRow({
  icon,
  children,
  trailing
}: {
  icon: React.ReactNode
  children: React.ReactNode
  trailing?: React.ReactNode
}): React.JSX.Element {
  return (
    <div className="flex h-6 min-w-0 items-center gap-2 px-1 text-[13px] text-foreground">
      <span className="flex shrink-0 text-muted-foreground [&_svg]:size-3.5">{icon}</span>
      {children}
      {trailing}
    </div>
  )
}

export function SummaryBranchSection({ branch }: { branch: SummaryBranch }): React.JSX.Element {
  const t = useTranslate()
  return (
    <SummarySection
      title={t('workspaceSummary.branch.title', 'Branch')}
      testId="workspace-summary-branch"
    >
      <div className="flex flex-col gap-0.5">
        <BranchRow
          icon={branch.detached ? <GitCommitHorizontal /> : <GitBranch />}
          trailing={<UpstreamStat upstream={branch.upstream} />}
        >
          <span className="min-w-0 truncate font-mono text-xs font-medium" title={branch.name}>
            {branch.name}
          </span>
          {branch.detached ? (
            <span className="shrink-0 text-xs text-muted-foreground">
              {t('workspaceSummary.branch.detached', 'Detached HEAD')}
            </span>
          ) : null}
        </BranchRow>
        {branch.base ? (
          <BranchRow icon={<GitMerge />}>
            <span className="flex min-w-0 items-baseline gap-1.5 text-xs text-muted-foreground">
              <span className="shrink-0">{t('workspaceSummary.branch.base', 'from')}</span>
              <span className="min-w-0 truncate font-mono text-foreground/80" title={branch.base}>
                {branch.base}
              </span>
            </span>
          </BranchRow>
        ) : null}
      </div>
    </SummarySection>
  )
}
