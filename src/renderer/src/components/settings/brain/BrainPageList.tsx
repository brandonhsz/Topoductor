import { useState } from 'react'
import { BadgeCheck, BookUp, ChevronDown, ChevronRight, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { SettingsInsetGroup } from '@/components/bots/settings-view/BotSettingsRows'
import { getIntlLocale } from '@/i18n/i18n'
import { useTranslate } from '@/i18n/use-translate'
import type { BrainPage } from '../../../../../shared/brain/brain-types'
import { brainScopeLabel } from './brain-scope-label'

// A page nobody confirmed in this long may describe code or habits that changed since.
const STALE_AFTER_MS = 90 * 24 * 60 * 60 * 1000

function shortDate(at: number): string {
  return new Date(at).toLocaleDateString(getIntlLocale(), { month: 'short', day: 'numeric' })
}

/** Pages grouped by where they apply; a row opens to its full text. */
export function BrainPageList({
  pages,
  busy,
  onVerify,
  onForget,
  onPromote
}: {
  pages: readonly BrainPage[]
  busy: boolean
  onVerify: (page: BrainPage) => void
  onForget: (page: BrainPage) => void
  onPromote: (page: BrainPage) => void
}): React.JSX.Element {
  const t = useTranslate()
  const [open, setOpen] = useState<string | null>(null)
  const scopes = [...new Set(pages.map((page) => page.scope))]
  const verifyLabel = t('settings.brain.verify', 'Still true')
  const forgetLabel = t('settings.brain.forget', 'Forget')
  const promoteLabel = t('settings.brain.promote', 'Save to MAGI')
  const [now] = useState(() => Date.now())

  return (
    <div className="flex flex-col gap-3.5">
      {scopes.map((scope) => (
        <SettingsInsetGroup key={scope} title={brainScopeLabel(scope, t)}>
          {pages
            .filter((page) => page.scope === scope)
            .map((page) => {
              const expanded = open === page.id
              const Chevron = expanded ? ChevronDown : ChevronRight
              return (
                <div
                  key={page.id}
                  data-inset-row=""
                  className="group relative px-3 py-2 transition-colors hover:bg-accent/50"
                >
                  <button
                    type="button"
                    aria-expanded={expanded}
                    className="flex w-full items-start gap-1.5 text-left focus-visible:outline-none"
                    onClick={() => setOpen(expanded ? null : page.id)}
                  >
                    <Chevron className="mt-0.5 size-3 shrink-0 text-muted-foreground" />
                    <span className="min-w-0 flex-1 text-[13px] leading-[18.5px] text-foreground">
                      {page.title}
                    </span>
                  </button>
                  {expanded ? (
                    <p className="mt-1 ml-[18px] text-xs whitespace-pre-wrap text-muted-foreground">
                      {page.body}
                    </p>
                  ) : null}
                  <div className="mt-1 ml-[18px] flex items-center gap-1.5 text-2xs text-muted-foreground">
                    <span className="font-mono">{page.slug}</span>
                    <span aria-hidden>·</span>
                    <span className="tabular-nums">
                      {page.verifiedAt
                        ? t('settings.brain.verifiedOn', 'Checked {{date}}', {
                            date: shortDate(page.verifiedAt)
                          })
                        : t('settings.brain.neverVerified', 'Never checked')}
                    </span>
                    {(page.verifiedAt ?? page.createdAt) < now - STALE_AFTER_MS ? (
                      <>
                        <span aria-hidden>·</span>
                        <span className="text-status-warning-text">
                          {t('settings.brain.stale', 'Check it still holds')}
                        </span>
                      </>
                    ) : null}
                  </div>
                  <div className="pointer-events-none absolute top-1.5 right-2 flex items-center gap-0.5 rounded-md bg-sidebar/90 pl-1.5 opacity-0 backdrop-blur-xs transition-opacity group-focus-within:pointer-events-auto group-focus-within:opacity-100 group-hover:pointer-events-auto group-hover:opacity-100">
                    <Button
                      type="button"
                      variant="muted-field-icon"
                      size="icon-xs"
                      disabled={busy}
                      aria-label={verifyLabel}
                      title={verifyLabel}
                      onClick={() => onVerify(page)}
                    >
                      <BadgeCheck className="size-3" />
                    </Button>
                    <Button
                      type="button"
                      variant="muted-field-icon"
                      size="icon-xs"
                      aria-label={promoteLabel}
                      title={promoteLabel}
                      onClick={() => onPromote(page)}
                    >
                      <BookUp className="size-3" />
                    </Button>
                    <Button
                      type="button"
                      variant="ghost-destructive"
                      size="icon-xs"
                      disabled={busy}
                      aria-label={forgetLabel}
                      title={forgetLabel}
                      onClick={() => onForget(page)}
                    >
                      <Trash2 className="size-3" />
                    </Button>
                  </div>
                </div>
              )
            })}
        </SettingsInsetGroup>
      ))}
    </div>
  )
}
