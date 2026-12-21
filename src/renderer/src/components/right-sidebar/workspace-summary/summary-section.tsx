import type React from 'react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/class-names'

export function SummarySection({
  title,
  meta,
  children,
  testId
}: {
  title: string
  meta?: string | null
  children: React.ReactNode
  testId?: string
}): React.JSX.Element {
  return (
    <section
      aria-label={title}
      data-testid={testId}
      className="flex flex-col gap-2 border-t border-sidebar-border px-3 pt-3 pb-3 first:border-t-0"
    >
      <h3 className="flex min-w-0 items-center gap-2 px-1 text-2xs font-semibold tracking-wider text-muted-foreground uppercase">
        <span className="min-w-0 truncate">{title}</span>
        {meta ? (
          <span className="ml-auto shrink-0 font-medium tracking-normal normal-case tabular-nums">
            {meta}
          </span>
        ) : null}
      </h3>
      {children}
    </section>
  )
}

/** A muted line saying what is missing, with the one action that gets it. */
export function SummaryNotice({
  icon,
  children,
  action,
  tone = 'muted'
}: {
  icon?: React.ReactNode
  children: React.ReactNode
  action?: { label: string; icon?: React.ReactNode; onClick: () => void } | null
  tone?: 'muted' | 'error'
}): React.JSX.Element {
  return (
    <div className="flex min-w-0 flex-col items-start gap-2 px-1">
      <div
        className={cn(
          'flex min-w-0 items-start gap-2 text-xs leading-5',
          tone === 'error' ? 'text-destructive' : 'text-muted-foreground'
        )}
      >
        {icon ? <span className="mt-0.5 flex shrink-0 [&_svg]:size-3.5">{icon}</span> : null}
        <span className="min-w-0 wrap-anywhere">{children}</span>
      </div>
      {action ? (
        <Button variant="outline" size="xs" onClick={action.onClick}>
          {action.icon}
          {action.label}
        </Button>
      ) : null}
    </div>
  )
}

/** The trailing "see everything" link under a capped list. */
export function SummaryMoreLink({
  label,
  onClick
}: {
  label: string
  onClick: () => void
}): React.JSX.Element {
  return (
    <Button variant="link-muted" size="xs" className="-ml-1 self-start" onClick={onClick}>
      {label}
    </Button>
  )
}
