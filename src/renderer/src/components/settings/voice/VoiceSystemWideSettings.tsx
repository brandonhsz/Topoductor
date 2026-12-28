import { useEffect, useState } from 'react'
import { isPairedWebClientWindow } from '@/app-shell/chrome/desktop-window-chrome'
import { ShortcutKeyCombo } from '@/components/ui/ShortcutKeyCombo'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import { useShortcutKeyDetails } from '@/lib/keyboard/useShortcutLabel'
import { appStoreActions } from '@/store/actions'
import type { SystemDictationShortcutStatus } from '../../../../../shared/speech/dictation/system-dictation-types'
import type { VoiceSettings } from '../../../../../shared/speech/speech-types'
import { Button } from '../../ui/button'
import { Switch } from '../../ui/switch'
import { SettingsRow, SettingsSwitchRow } from '../form-controls/SettingsFormControls'
import { SettingsGroup } from '../section-layout/SettingsGroup'
import { VoiceControllerShortcutRow } from './VoiceControllerShortcutRow'

function useShortcutStatus(): SystemDictationShortcutStatus {
  const [status, setStatus] = useState<SystemDictationShortcutStatus>('off')
  useEffect(() => {
    let superseded = false
    const stop = window.api.systemDictation.onShortcutStatus((next) => {
      superseded = true
      setStatus(next)
    })
    window.api.systemDictation.getShortcutStatus().then(
      (initial) => {
        if (!superseded) {
          setStatus(initial)
        }
      },
      () => undefined
    )
    return () => {
      superseded = true
      stop()
    }
  }, [])
  return status
}

function shortcutProblem(status: SystemDictationShortcutStatus, t: Translate): string | undefined {
  if (status === 'shortcut-taken') {
    return t(
      'components.settings.voice.systemWide.shortcutTaken',
      'Another app is using this shortcut. Choose a different one.'
    )
  }
  if (status === 'no-shortcut') {
    return t(
      'components.settings.voice.systemWide.noShortcut',
      'Choose a shortcut that includes Ctrl, Alt or Cmd.'
    )
  }
  return undefined
}

export function VoiceSystemWideSettings({
  voiceSettings,
  onUpdateVoiceSettings
}: {
  voiceSettings: VoiceSettings
  onUpdateVoiceSettings: (updates: Partial<VoiceSettings>) => void
}): React.JSX.Element | null {
  const t = useTranslate()
  const status = useShortcutStatus()
  const shortcut = useShortcutKeyDetails('voice.dictationAnywhere')
  // A paired browser can't type into the apps on its computer.
  if (isPairedWebClientWindow()) {
    return null
  }
  const label = t('components.settings.voice.systemWide.label', 'Dictate in any app')
  const on = voiceSettings.systemWide === true
  return (
    <SettingsGroup>
      <SettingsRow
        label={label}
        description={t(
          'components.settings.voice.systemWide.followsMode',
          'Writes what you say wherever your cursor is. Its shortcut follows the mode above.'
        )}
        control={
          <Switch
            checked={on}
            aria-label={label}
            disabled={!voiceSettings.enabled}
            onCheckedChange={(systemWide) => onUpdateVoiceSettings({ systemWide })}
          />
        }
      />
      {on ? (
        <>
          <SettingsRow
            label={t('components.settings.voice.input.shortcut', 'Shortcut')}
            description={shortcutProblem(status, t)}
            control={
              <div className="flex items-center gap-2">
                <ShortcutKeyCombo keys={shortcut.keys} doubleTap={shortcut.doubleTap} />
                <Button
                  variant="ghost"
                  size="xs"
                  onClick={() =>
                    appStoreActions.openSettingsTarget({ pane: 'shortcuts', repoId: null })
                  }
                >
                  {t('components.settings.voice.input.changeShortcut', 'Change')}
                </Button>
              </div>
            }
          />
          {navigator.userAgent.includes('Windows') ? (
            <VoiceControllerShortcutRow
              buttons={voiceSettings.systemWideControllerButtons ?? []}
              onChange={(systemWideControllerButtons) =>
                onUpdateVoiceSettings({ systemWideControllerButtons })
              }
            />
          ) : null}
          <SettingsSwitchRow
            label={t('components.settings.voice.systemWide.pillAlways', 'Always show the pill')}
            description={t(
              'components.settings.voice.systemWide.pillAlwaysDescription',
              'Drag it anywhere, or click it to dictate. Off, it shows only while you dictate.'
            )}
            checked={voiceSettings.systemWidePillOnlyWhileDictating !== true}
            onChange={(always) =>
              onUpdateVoiceSettings({ systemWidePillOnlyWhileDictating: !always })
            }
          />
          <SettingsSwitchRow
            label={t('components.settings.voice.systemWide.sounds', 'Sounds')}
            description={t(
              'components.settings.voice.systemWide.soundsDescription',
              'Plays a short sound when dictation starts and ends.'
            )}
            checked={voiceSettings.systemWideSounds !== false}
            onChange={(systemWideSounds) => onUpdateVoiceSettings({ systemWideSounds })}
          />
        </>
      ) : null}
    </SettingsGroup>
  )
}
