import { SettingsInsetGroup } from '@/components/bots/settings-view/BotSettingsRows'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import type { BrainSearchMiss } from '../../../../../shared/brain/brain-types'

/** Agents' searches that found nothing: a page worth writing, or a sign keyword search falls short. */
export function BrainSearchMissList({
  misses
}: {
  misses: readonly BrainSearchMiss[]
}): React.JSX.Element | null {
  const t = useTranslate()
  const locale = useIntlLocale()
  if (misses.length === 0) {
    return null
  }
  return (
    <SettingsInsetGroup
      title={t('settings.brain.missesTitle', 'Searches that found nothing')}
      foot={t(
        'settings.brain.missesFoot',
        'What agents looked for and didn’t find. Add a page for it; if the page exists under other words, keyword search is falling short.'
      )}
    >
      {misses.map((miss) => (
        <div
          key={`${miss.at}-${miss.query}`}
          data-inset-row=""
          className="flex items-center gap-2 px-3 py-1.5 text-[13px]"
        >
          <span className="min-w-0 flex-1 truncate text-foreground">{miss.query}</span>
          <span className="shrink-0 text-2xs text-muted-foreground tabular-nums">
            {new Date(miss.at).toLocaleDateString(locale, {
              month: 'short',
              day: 'numeric'
            })}
          </span>
        </div>
      ))}
    </SettingsInsetGroup>
  )
}
