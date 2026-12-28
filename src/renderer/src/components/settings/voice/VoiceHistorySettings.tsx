import { useEffect, useState } from 'react'
import { Copy, Trash2 } from 'lucide-react'
import type { SystemDictationHistoryEntry } from '../../../../../shared/speech/dictation/system-dictation-types'
import { foldDictationText } from '../../../../../shared/speech/dictation/dictation-text-folding'
import type { VoiceSettings } from '../../../../../shared/speech/speech-types'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { Button } from '../../ui/button'
import { Input } from '../../ui/input'
import { SettingsSwitchRow } from '../form-controls/SettingsFormControls'
import { SettingsGroup } from '../section-layout/SettingsGroup'

const WHEN: Intl.DateTimeFormatOptions = { dateStyle: 'medium', timeStyle: 'short' }

function useDictationHistory() {
  const [entries, setEntries] = useState<SystemDictationHistoryEntry[]>([])
  useEffect(() => {
    let stale = false
    const load = (): void => {
      window.api.systemDictation.getHistory().then(
        (next) => {
          if (!stale) {
            setEntries(next)
          }
        },
        () => undefined
      )
    }
    load()
    // The user dictates into other apps, then comes back to look.
    window.addEventListener('focus', load)
    return () => {
      stale = true
      window.removeEventListener('focus', load)
    }
  }, [])
  const forget = (id: string | null): void => {
    setEntries((current) => (id === null ? [] : current.filter((it) => it.id !== id)))
    void window.api.systemDictation.forgetHistory(id)
  }
  return { entries, forget }
}

export function VoiceHistorySettings({
  voiceSettings,
  onUpdateVoiceSettings
}: {
  voiceSettings: VoiceSettings
  onUpdateVoiceSettings: (updates: Partial<VoiceSettings>) => void
}): React.JSX.Element {
  const t = useTranslate()
  const dates = new Intl.DateTimeFormat(useIntlLocale(), WHEN)
  const { entries, forget } = useDictationHistory()
  const [query, setQuery] = useState('')
  const wanted = foldDictationText(query.trim()).folded
  const shown = entries.filter((it) =>
    foldDictationText(`${it.text}\n${it.app}`).folded.includes(wanted)
  )
  const searchLabel = t('components.settings.voice.history.search', 'Search what you dictated')
  return (
    <SettingsGroup title={t('components.settings.voice.history.title', 'History')}>
      <SettingsSwitchRow
        label={t('components.settings.voice.history.keep', 'Keep what I dictate')}
        description={t(
          'components.settings.voice.history.keepDescription',
          'The last 500 dictations into other apps, saved only on this computer.'
        )}
        checked={voiceSettings.systemWideHistory !== false}
        onChange={(systemWideHistory) => onUpdateVoiceSettings({ systemWideHistory })}
      />
      {entries.length > 0 ? (
        <div data-settings-row="" className="space-y-3 py-3">
          <div className="flex gap-2">
            <Input
              type="search"
              className="h-8 flex-1"
              value={query}
              placeholder={searchLabel}
              aria-label={searchLabel}
              onChange={(event) => setQuery(event.target.value)}
            />
            <Button type="button" variant="outline" size="sm" onClick={() => forget(null)}>
              {t('components.settings.voice.history.clear', 'Delete all')}
            </Button>
          </div>
          {shown.length > 0 ? (
            <ul className="max-h-80 divide-y divide-border overflow-y-auto scrollbar-sleek">
              {shown.map((entry) => (
                <li key={entry.id} className="flex items-start gap-1 py-2">
                  <div className="min-w-0 flex-1">
                    <p className="text-[13px] break-words">{entry.text}</p>
                    <p className="text-xs text-muted-foreground">
                      {[dates.format(entry.at), entry.app].filter(Boolean).join(' · ')}
                    </p>
                  </div>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-xs"
                    aria-label={t('components.settings.voice.history.copy', 'Copy')}
                    onClick={() => void window.api.ui.writeClipboardText(entry.text)}
                  >
                    <Copy />
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-xs"
                    aria-label={t('components.settings.voice.history.delete', 'Delete')}
                    onClick={() => forget(entry.id)}
                  >
                    <Trash2 />
                  </Button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-xs text-muted-foreground">
              {t('components.settings.voice.history.noMatch', 'Nothing matches.')}
            </p>
          )}
        </div>
      ) : null}
    </SettingsGroup>
  )
}
