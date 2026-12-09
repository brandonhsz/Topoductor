// How many workers the bot may run at once on each computer: this one and every paired server.
import { useContext } from 'react'
import { Users } from 'lucide-react'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { useTranslate } from '@/i18n/use-translate'
import type { Bot } from '../../../../../shared/bot-types'
import type { BotUpdateParams } from '../../../../../shared/rpc-contract/bots-params'
import { SettingsControlsOffContext, SettingsInsetGroup, SettingsInsetRow } from './BotSettingsRows'

const CHOICES = [1, 2, 3, 4, 6, 8] as const
const NO_LIMIT = 'none'

export function BotWorkerLimitGroup({
  bot,
  update
}: {
  bot: Bot
  update: (updates: BotUpdateParams['updates']) => Promise<Bot | null>
}): React.JSX.Element {
  const t = useTranslate()
  const controlsOff = useContext(SettingsControlsOffContext)
  const label = t('bots.settingsView.workersAtOnce', 'Workers at once')
  const limit = bot.maxWorkers
  const choices =
    limit === undefined || CHOICES.some((n) => n === limit) ? CHOICES : [...CHOICES, limit]
  return (
    <SettingsInsetGroup
      foot={t(
        'bots.settingsView.workersAtOnceFoot',
        'Counted on each computer apart. At the limit, Topo refuses a new worker and tells the bot which paired computers have room for work not tied to an item.'
      )}
    >
      <SettingsInsetRow
        icon={<Users />}
        title={label}
        end={
          <Select
            value={limit === undefined ? NO_LIMIT : String(limit)}
            disabled={controlsOff}
            onValueChange={(value) => {
              void update({ maxWorkers: value === NO_LIMIT ? null : Number(value) })
            }}
          >
            <SelectTrigger size="sm" className="w-32 max-w-full" aria-label={label}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={NO_LIMIT}>{t('bots.settingsView.noLimit', 'No limit')}</SelectItem>
              {choices.map((n) => (
                <SelectItem key={n} value={String(n)}>
                  {String(n)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        }
      />
    </SettingsInsetGroup>
  )
}
