import { useState } from 'react'
import { Plus } from 'lucide-react'
import type { VoiceSettings } from '../../../../../shared/speech/speech-types'
import {
  DICTATION_TONES,
  MAX_DICTATION_TONE_APP_LENGTH,
  MAX_DICTATION_TONE_RULES,
  type DictationTone
} from '../../../../../shared/speech/dictation/dictation-tone'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import { Button } from '../../ui/button'
import { Input } from '../../ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../../ui/select'
import { SettingsGroup } from '../section-layout/SettingsGroup'
import { VoiceEntryRow } from './VoiceEntryRow'

function toneLabel(tone: DictationTone, t: Translate): string {
  switch (tone) {
    case 'formal':
      return t('components.settings.voice.tone.formal', 'Formal')
    case 'casual':
      return t('components.settings.voice.tone.casual', 'Casual')
    case 'very-casual':
      return t('components.settings.voice.tone.veryCasual', 'Very casual')
  }
}

export function VoiceToneSettings({
  voiceSettings,
  cleanupOn,
  onUpdateVoiceSettings
}: {
  voiceSettings: VoiceSettings
  cleanupOn: boolean
  onUpdateVoiceSettings: (updates: Partial<VoiceSettings>) => void
}): React.JSX.Element {
  const t = useTranslate()
  const [app, setApp] = useState('')
  const [tone, setTone] = useState<DictationTone>('casual')
  const rules = voiceSettings.dictationToneRules ?? []
  const canAdd = app.trim() !== '' && rules.length < MAX_DICTATION_TONE_RULES
  const appLabel = t('components.settings.voice.tone.app', 'App or site, such as WhatsApp or Gmail')

  const add = (event: React.FormEvent): void => {
    event.preventDefault()
    if (!canAdd) {
      return
    }
    const added = { app: app.trim(), tone }
    onUpdateVoiceSettings({
      dictationToneRules: [...rules.filter((it) => it.app !== added.app), added]
    })
    setApp('')
  }

  return (
    <SettingsGroup title={t('components.settings.voice.tone.title', 'Tone by app')}>
      <div data-settings-row="" className="space-y-3 py-3">
        <p className="text-xs text-muted-foreground">
          {cleanupOn
            ? t(
                'components.settings.voice.tone.description',
                'AI cleanup writes in the tone you choose for each app. Your window titles stay on this computer.'
              )
            : t(
                'components.settings.voice.tone.needsCleanup',
                'Turn on AI cleanup above to use tones.'
              )}
        </p>
        {rules.length > 0 ? (
          <ul>
            {rules.map((rule) => (
              <VoiceEntryRow
                key={rule.app}
                from={rule.app}
                to={toneLabel(rule.tone, t)}
                removeLabel={t('components.settings.voice.tone.remove', 'Remove {{app}}', {
                  app: rule.app
                })}
                onRemove={() =>
                  onUpdateVoiceSettings({ dictationToneRules: rules.filter((it) => it !== rule) })
                }
              />
            ))}
          </ul>
        ) : null}
        <form className="flex flex-wrap gap-2" onSubmit={add}>
          <Input
            className="h-8 min-w-36 flex-1"
            value={app}
            maxLength={MAX_DICTATION_TONE_APP_LENGTH}
            placeholder={appLabel}
            aria-label={appLabel}
            onChange={(event) => setApp(event.target.value)}
          />
          <Select
            value={tone}
            onValueChange={(value) =>
              setTone(DICTATION_TONES.find((it) => it === value) ?? 'casual')
            }
          >
            <SelectTrigger
              size="sm"
              className="min-w-32"
              aria-label={t('components.settings.voice.tone.tone', 'Tone')}
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {DICTATION_TONES.map((it) => (
                <SelectItem key={it} value={it}>
                  {toneLabel(it, t)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button type="submit" variant="outline" size="sm" disabled={!canAdd}>
            <Plus className="size-3.5" />
            {t('components.settings.voice.vocabulary.add', 'Add')}
          </Button>
        </form>
      </div>
    </SettingsGroup>
  )
}
