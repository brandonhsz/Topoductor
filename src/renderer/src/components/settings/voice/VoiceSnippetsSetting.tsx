import { useState } from 'react'
import { Plus } from 'lucide-react'
import type { VoiceSettings } from '../../../../../shared/speech/speech-types'
import {
  MAX_DICTATION_SNIPPET_TEXT_LENGTH,
  MAX_DICTATION_SNIPPET_TRIGGER_LENGTH,
  MAX_DICTATION_SNIPPETS
} from '../../../../../shared/speech/dictation/dictation-snippets'
import { useTranslate } from '@/i18n/use-translate'
import { Button } from '../../ui/button'
import { Input } from '../../ui/input'
import { SettingsSubsectionHeader } from '../form-controls/SettingsFormControls'
import { VoiceEntryRow } from './VoiceEntryRow'

export function VoiceSnippetsSetting({
  voiceSettings,
  onUpdateVoiceSettings
}: {
  voiceSettings: VoiceSettings
  onUpdateVoiceSettings: (updates: Partial<VoiceSettings>) => void
}): React.JSX.Element {
  const t = useTranslate()
  const [trigger, setTrigger] = useState('')
  const [text, setText] = useState('')
  const snippets = voiceSettings.dictationSnippets ?? []
  const canAdd =
    trigger.trim() !== '' && text.trim() !== '' && snippets.length < MAX_DICTATION_SNIPPETS
  const triggerLabel = t('components.settings.voice.snippets.trigger', 'When I say')
  const textLabel = t('components.settings.voice.snippets.text', 'Write')

  const add = (event: React.FormEvent): void => {
    event.preventDefault()
    if (!canAdd) {
      return
    }
    const added = { trigger: trigger.trim(), text: text.trim() }
    // Saving a trigger again replaces its text.
    onUpdateVoiceSettings({
      dictationSnippets: [...snippets.filter((it) => it.trigger !== added.trigger), added]
    })
    setTrigger('')
    setText('')
  }

  return (
    <div className="space-y-3">
      <SettingsSubsectionHeader
        title={t('components.settings.voice.snippets.title', 'Snippets')}
        description={t(
          'components.settings.voice.snippets.description',
          'Say a short phrase and Topo writes the full text, such as your email address.'
        )}
      />
      {snippets.length > 0 ? (
        <ul>
          {snippets.map((snippet) => (
            <VoiceEntryRow
              key={snippet.trigger}
              from={snippet.trigger}
              to={snippet.text}
              removeLabel={t('components.settings.voice.snippets.remove', 'Remove {{trigger}}', {
                trigger: snippet.trigger
              })}
              onRemove={() =>
                onUpdateVoiceSettings({
                  dictationSnippets: snippets.filter((it) => it !== snippet)
                })
              }
            />
          ))}
        </ul>
      ) : null}
      <form className="flex flex-wrap gap-2" onSubmit={add}>
        <Input
          className="h-8 min-w-36 flex-1"
          value={trigger}
          maxLength={MAX_DICTATION_SNIPPET_TRIGGER_LENGTH}
          placeholder={triggerLabel}
          aria-label={triggerLabel}
          onChange={(event) => setTrigger(event.target.value)}
        />
        <Input
          className="h-8 min-w-36 flex-[2]"
          value={text}
          maxLength={MAX_DICTATION_SNIPPET_TEXT_LENGTH}
          placeholder={textLabel}
          aria-label={textLabel}
          onChange={(event) => setText(event.target.value)}
        />
        <Button type="submit" variant="outline" size="sm" disabled={!canAdd}>
          <Plus className="size-3.5" />
          {t('components.settings.voice.vocabulary.add', 'Add')}
        </Button>
      </form>
    </div>
  )
}
