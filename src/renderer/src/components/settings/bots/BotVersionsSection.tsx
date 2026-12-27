import { useCallback, useEffect, useState } from 'react'
import { toast } from 'sonner'
import { botErrorMessage } from '@/components/bots/core/bot-presentation'
import { useTranslate } from '@/i18n/use-translate'
import { callBotRpc } from '@/lib/bot-hosts'
import type { Bot } from '../../../../../shared/bot-types'
import type { BotVersionView } from '../../../../../shared/bots/bot-versions'
import { SettingsSubsectionHeader } from '../form-controls/SettingsFormControls'
import { BotVersionsList } from './BotVersionsList'

/** Settings › Bots › Versions: its soul, tools and automations as saved, each one restorable. */
export function BotVersionsSection({ bot }: { bot: Bot }): React.JSX.Element {
  const t = useTranslate()
  const { hostId, id: botId } = bot
  const [rows, setRows] = useState<BotVersionView[] | null>(null)
  const load = useCallback(
    () =>
      callBotRpc<{ rows: BotVersionView[] }>({ hostId }, 'bots.versions.list', { botId }).then(
        (result) => result.rows
      ),
    [botId, hostId]
  )
  useEffect(() => {
    let current = true
    setRows(null)
    load()
      .then((next) => current && setRows(next))
      .catch((error: unknown) => current && toast.error(botErrorMessage(error)))
    return () => {
      current = false
    }
  }, [load])

  const restore = async (row: BotVersionView): Promise<void> => {
    try {
      const { missing } = await callBotRpc<{ missing: number }>(
        { hostId },
        'bots.versions.restore',
        { botId, id: row.id }
      )
      toast.success(
        missing > 0
          ? t(
              'settings.bots.versions.restoredMissing',
              'Restored. {{count}} deleted automations couldn’t come back.',
              {
                count: missing,
                defaultValue_one: 'Restored. 1 deleted automation couldn’t come back.'
              }
            )
          : t('settings.bots.versions.restored', 'Restored. The version it replaced is kept.')
      )
      setRows(await load())
    } catch (error) {
      toast.error(botErrorMessage(error))
    }
  }

  return (
    <section className="space-y-4">
      <SettingsSubsectionHeader
        title={t('settings.bots.versions.title', 'Versions')}
        description={t(
          'settings.bots.versions.description',
          'Topo saves {{name}}’s soul, tools and automations before and after each of its turns. Restoring keeps the version it replaces. Tool sign-ins and deleted automations don’t come back.',
          { name: bot.name }
        )}
      />
      {rows === null ? (
        <p className="text-xs text-muted-foreground">
          {t('settings.bots.versions.loading', 'Reading versions…')}
        </p>
      ) : (
        <BotVersionsList rows={rows} onRestore={(row) => void restore(row)} />
      )}
    </section>
  )
}
