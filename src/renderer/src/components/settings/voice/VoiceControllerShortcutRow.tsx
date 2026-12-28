import { useEffect, useState } from 'react'
import { X } from 'lucide-react'
import { ShortcutKeyCombo } from '@/components/ui/ShortcutKeyCombo'
import { useTranslate } from '@/i18n/use-translate'
import {
  controllerButtonLabel,
  type ControllerButton
} from '../../../../../shared/speech/dictation/controller-buttons'
import { Button } from '../../ui/button'
import { SettingsRow } from '../form-controls/SettingsFormControls'

/** Picks the controller combination by pressing it. */
export function VoiceControllerShortcutRow({
  buttons,
  onChange
}: {
  buttons: ControllerButton[]
  onChange: (buttons: ControllerButton[]) => void
}): React.JSX.Element {
  const t = useTranslate()
  const [capturing, setCapturing] = useState(false)
  const cancel = (): void => void window.api.systemDictation.cancelControllerCapture()
  useEffect(() => (capturing ? cancel : undefined), [capturing])

  const capture = async (): Promise<void> => {
    setCapturing(true)
    const picked = await window.api.systemDictation.captureController().catch(() => null)
    setCapturing(false)
    if (picked) {
      onChange(picked)
    }
  }

  return (
    <SettingsRow
      label={t('components.settings.voice.controller.label', 'Controller buttons')}
      description={
        capturing
          ? t(
              'components.settings.voice.controller.capturing',
              'Press the buttons together, then let go.'
            )
          : t(
              'components.settings.voice.controller.description',
              'Games also receive these buttons, so choose ones you do not play with.'
            )
      }
      control={
        <div className="flex items-center gap-2">
          {buttons.length > 0 && !capturing ? (
            <>
              <ShortcutKeyCombo keys={buttons.map(controllerButtonLabel)} />
              <Button
                variant="ghost"
                size="icon-xs"
                aria-label={t(
                  'components.settings.voice.controller.remove',
                  'Remove controller buttons'
                )}
                onClick={() => onChange([])}
              >
                <X />
              </Button>
            </>
          ) : null}
          <Button variant="ghost" size="xs" onClick={capturing ? cancel : () => void capture()}>
            {capturing
              ? t('components.settings.voice.controller.cancel', 'Cancel')
              : buttons.length > 0
                ? t('components.settings.voice.input.changeShortcut', 'Change')
                : t('components.settings.voice.controller.choose', 'Choose')}
          </Button>
        </div>
      }
    />
  )
}
