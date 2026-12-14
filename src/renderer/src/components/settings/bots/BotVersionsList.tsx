import { useState } from 'react'
import { ChevronRight, RotateCcw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { SettingsInsetGroup } from '@/components/bots/settings-view/BotSettingsRows'
import { useIntlLocale, useTranslate, type Translate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import {
  BOT_VERSION_PARTS,
  botVersionLineChange,
  type BotVersionPart,
  type BotVersionView
} from '../../../../../shared/bots/bot-versions'

function partTitle(part: BotVersionPart, t: Translate): string {
  switch (part) {
    case 'soul':
      return t('settings.bots.versions.soul', 'Soul')
    case 'tools':
      return t('settings.bots.versions.tools', 'Tools')
    case 'automations':
      return t('settings.bots.versions.automations', 'Automations')
  }
}

function author(row: BotVersionView, t: Translate): string {
  switch (row.by.kind) {
    case 'chat':
      return row.chat
        ? t('settings.bots.versions.byChat', 'In {{chat}}', { chat: row.chat })
        : t('settings.bots.versions.byClosedChat', 'In a chat')
    case 'outside':
      return t('settings.bots.versions.byOutside', 'Outside its chats')
    case 'restore':
      return t('settings.bots.versions.byRestore', 'Restored')
  }
}

/** What a version holds, beside the one before it. */
function summary(row: BotVersionView, before: BotVersionView | undefined, t: Translate): string {
  if (row.part !== 'soul') {
    let count = 0
    try {
      const parsed: unknown = JSON.parse(row.text)
      count = Array.isArray(parsed) ? parsed.length : 0
    } catch {
      count = 0
    }
    return row.part === 'tools'
      ? t('settings.bots.versions.toolCount', '{{count}} tools', {
          count,
          defaultValue_one: '{{count}} tool'
        })
      : t('settings.bots.versions.automationCount', '{{count}} automations', {
          count,
          defaultValue_one: '{{count}} automation'
        })
  }
  if (!before) {
    return t('settings.bots.versions.earliest', 'Earliest saved')
  }
  const { added, removed } = botVersionLineChange(before.text, row.text)
  return t('settings.bots.versions.lines', '{{added}} lines added, {{removed}} removed', {
    added,
    removed
  })
}

function Row({
  row,
  before,
  current,
  open,
  onToggle,
  onRestore
}: {
  row: BotVersionView
  before: BotVersionView | undefined
  current: boolean
  open: boolean
  onToggle: () => void
  onRestore: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const locale = useIntlLocale()
  const when = new Date(row.at).toLocaleString(locale, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit'
  })
  return (
    <div data-inset-row="" className="px-3 py-2.5 transition-colors hover:bg-accent/40">
      <button
        type="button"
        aria-expanded={open}
        className="flex w-full items-start gap-2.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring"
        onClick={onToggle}
      >
        <span className="min-w-0 flex-1">
          <span className="block text-[13px] leading-[18px] text-foreground">
            {summary(row, before, t)}
            {current ? (
              <span className="ml-1.5 text-muted-foreground">
                {t('settings.bots.versions.current', '(current)')}
              </span>
            ) : null}
          </span>
          <span className="mt-0.5 flex items-center gap-1.5 text-2xs text-muted-foreground">
            <span className="min-w-0 flex-1 truncate">{author(row, t)}</span>
            <span className="shrink-0 tabular-nums">{when}</span>
          </span>
        </span>
        <ChevronRight
          className={cn(
            'mt-1 size-3.5 shrink-0 text-muted-foreground/70 transition-transform duration-150',
            open ? 'rotate-90' : null
          )}
        />
      </button>
      {open ? (
        <div className="mt-2.5 space-y-2">
          <pre className="scrollbar-sleek max-h-64 overflow-auto whitespace-pre-wrap break-words rounded-md bg-foreground/[0.045] p-2 font-mono text-2xs leading-[17px] text-foreground dark:bg-background/50">
            {row.text}
          </pre>
          {current ? null : row.restorable ? (
            <div className="flex justify-end">
              <Button type="button" size="xs" variant="ghost" onClick={onRestore}>
                <RotateCcw />
                {t('settings.bots.versions.restore', 'Restore this version')}
              </Button>
            </div>
          ) : (
            <p className="text-2xs text-muted-foreground">
              {t(
                'settings.bots.versions.redacted',
                'Saved with something secret-looking hidden, so it can’t be restored.'
              )}
            </p>
          )}
        </div>
      ) : null}
    </div>
  )
}

/** A bot's saved versions, one card per part, newest first. */
export function BotVersionsList({
  rows,
  onRestore
}: {
  rows: readonly BotVersionView[]
  onRestore: (row: BotVersionView) => void
}): React.JSX.Element {
  const t = useTranslate()
  const [open, setOpen] = useState<string | null>(null)
  return (
    <div className="flex flex-col gap-3.5">
      {BOT_VERSION_PARTS.map((part) => {
        const own = rows.filter((row) => row.part === part)
        return own.length === 0 ? null : (
          <SettingsInsetGroup key={part} title={partTitle(part, t)}>
            {own.map((row, index) => (
              <Row
                key={row.id}
                row={row}
                before={own[index + 1]}
                current={index === 0}
                open={open === row.id}
                onToggle={() => setOpen(open === row.id ? null : row.id)}
                onRestore={() => onRestore(row)}
              />
            ))}
          </SettingsInsetGroup>
        )
      })}
    </div>
  )
}
