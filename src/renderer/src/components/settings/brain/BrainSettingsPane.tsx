import { useCallback, useEffect, useState } from 'react'
import { Plus, Search, Sparkles } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { LoadingSpinner } from '@/components/ui/LoadingSpinner'
import { useTranslate } from '@/i18n/use-translate'
import type { BrainPage, BrainProposal } from '../../../../../shared/brain/brain-types'
import type { SettingsHostScope } from '../../../runtime/hosts/selection/settings-host-scope'
import { SettingsHostScopeUnavailableNotice } from '../host-scope/SettingsHostScopePicker'
import { BrainInboxList } from './BrainInboxList'
import { BrainPageList } from './BrainPageList'
import { BrainSearchMissList } from './BrainSearchMissList'
import { BrainConstellationDialog } from './constellation/BrainConstellationDialog'
import { promoteBrainPageToMagi } from './brain-magi-promotion'
import {
  decideBrainProposal,
  forgetBrainPage,
  restoreBrainPage,
  readBrainOverview,
  rememberInBrain,
  verifyBrainPage,
  type BrainOverview
} from './brain-settings-rpc'

const TITLE_MAX = 80

const errorText = (error: unknown): string =>
  error instanceof Error ? error.message : String(error)

function matches(page: BrainPage, filter: string): boolean {
  const needle = filter.trim().toLocaleLowerCase()
  return (
    needle === '' ||
    page.title.toLocaleLowerCase().includes(needle) ||
    page.body.toLocaleLowerCase().includes(needle)
  )
}

/** The owner's second brain on the host Settings is scoped to: proposals to approve, then pages. */
export function BrainSettingsPane({
  hostScope
}: {
  hostScope: SettingsHostScope
}): React.JSX.Element {
  const t = useTranslate()
  const { target, available } = hostScope
  const [overview, setOverview] = useState<BrainOverview | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [filter, setFilter] = useState('')
  const [quickAdd, setQuickAdd] = useState('')
  const [sky, setSky] = useState(false)

  const load = useCallback(async () => {
    try {
      setOverview(await readBrainOverview(target))
      setLoadError(null)
    } catch (error) {
      setLoadError(errorText(error))
    }
  }, [target])

  useEffect(() => {
    if (available) {
      void load()
    }
  }, [available, load])

  const run = async (change: () => Promise<unknown>): Promise<boolean> => {
    setBusy(true)
    const ok = await attemptBrainChange(change)
    setBusy(false)
    await load()
    return ok
  }

  if (!available) {
    return <SettingsHostScopeUnavailableNotice />
  }
  if (loadError) {
    return (
      <div className="flex items-center gap-3 text-sm text-muted-foreground">
        <span className="min-w-0 flex-1">
          {t('settings.brain.loadFailed', 'Couldn’t read the second brain: {{error}}', {
            error: loadError
          })}
        </span>
        <Button type="button" size="xs" variant="outline" onClick={() => void load()}>
          {t('settings.brain.retry', 'Retry')}
        </Button>
      </div>
    )
  }
  if (!overview) {
    return <LoadingSpinner className="size-4" />
  }

  const submitQuickAdd = async (): Promise<void> => {
    const text = quickAdd.trim()
    if (busy || text === '') {
      return
    }
    const title = text.split('\n')[0]!.slice(0, TITLE_MAX)
    if (await run(() => rememberInBrain(target, title, text))) {
      setQuickAdd('')
    }
  }
  const decide = (proposal: BrainProposal, decision: 'approve' | 'reject'): void => {
    void run(() => decideBrainProposal(target, proposal.id, decision))
  }
  const forget = async (page: BrainPage): Promise<void> => {
    if (!(await run(() => forgetBrainPage(target, page.id)))) {
      return
    }
    toast.success(t('settings.brain.forgotten', 'Forgot “{{title}}”', { title: page.title }), {
      action: {
        label: t('common.undo', 'Undo'),
        onClick: () => void run(() => restoreBrainPage(target, page.id))
      }
    })
  }
  const shown = overview.pages.filter((page) => matches(page, filter))

  return (
    <div className="flex flex-col gap-5">
      <div className="flex h-9 items-center gap-2 rounded-lg border border-border bg-background px-3 shadow-xs transition-colors focus-within:border-ring dark:bg-input/50">
        <Plus className="size-3.5 shrink-0 text-muted-foreground" />
        <input
          type="text"
          aria-label={t('settings.brain.addLabel', 'Remember something')}
          placeholder={t('settings.brain.addPlaceholder', 'Remember something for every agent…')}
          value={quickAdd}
          readOnly={busy}
          onChange={(event) => setQuickAdd(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
              event.preventDefault()
              void submitQuickAdd()
            }
          }}
          className="min-w-0 flex-1 bg-transparent text-[13px] text-foreground outline-none placeholder:text-muted-foreground"
        />
        {quickAdd.trim() !== '' ? (
          <Button type="button" size="xs" disabled={busy} onClick={() => void submitQuickAdd()}>
            {t('settings.brain.save', 'Save')}
          </Button>
        ) : null}
      </div>

      <BrainInboxList proposals={overview.inbox} busy={busy} onDecide={decide} />

      {overview.pages.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          {t(
            'settings.brain.empty',
            'Nothing saved yet. Agents propose what they learn and it waits here for you, or add something above.'
          )}
        </p>
      ) : (
        <div className="flex flex-col gap-3.5">
          <div className="flex items-center gap-2">
            <div className="flex h-8 min-w-0 flex-1 items-center gap-2 rounded-md border border-border px-2.5">
              <Search className="size-3.5 shrink-0 text-muted-foreground" />
              <input
                type="search"
                aria-label={t('settings.brain.filterLabel', 'Filter pages')}
                placeholder={t('settings.brain.filterPlaceholder', 'Filter {{count}} pages', {
                  count: overview.pages.length
                })}
                value={filter}
                onChange={(event) => setFilter(event.target.value)}
                className="min-w-0 flex-1 bg-transparent text-[13px] outline-none placeholder:text-muted-foreground"
              />
            </div>
            <Button type="button" size="sm" variant="outline" onClick={() => setSky(true)}>
              <Sparkles className="size-3.5" />
              {t('settings.brain.constellation.open', 'View as stars')}
            </Button>
          </div>
          {shown.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              {t('settings.brain.noMatch', 'No page matches.')}
            </p>
          ) : (
            <BrainPageList
              pages={shown}
              busy={busy}
              onVerify={(page) => void run(() => verifyBrainPage(target, page.id))}
              onForget={(page) => void forget(page)}
              onPromote={(page) => void promoteBrainPageToMagi(page)}
            />
          )}
        </div>
      )}
      <BrainSearchMissList misses={overview.misses} />
      {sky ? (
        <BrainConstellationDialog
          open={sky}
          onOpenChange={setSky}
          pages={overview.pages}
          waiting={overview.inbox.length}
        />
      ) : null}
    </div>
  )
}

async function attemptBrainChange(change: () => Promise<unknown>): Promise<boolean> {
  try {
    await change()
    return true
  } catch (error) {
    toast.error(errorText(error))
    return false
  }
}
