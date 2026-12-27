import { defineFixture } from '../../../component-fixtures/component-fixture'
import type { SystemDictationPresentation } from '../../../../../shared/speech/dictation/system-dictation-types'
import { DictationOverlayPill } from './DictationOverlayRoot'

const presentation: SystemDictationPresentation = {
  phase: 'recording',
  words: '',
  status: 'Listening…',
  level: 0.6,
  dark: false,
  finishLabel: 'Finish',
  cancelLabel: 'Cancel'
}
const shot = (change: Partial<SystemDictationPresentation>) =>
  defineFixture({
    width: 440,
    render: () => (
      <DictationOverlayPill presentation={{ ...presentation, ...change }} notice={null} />
    )
  })

export const listening = shot({})
export const words = shot({
  words: 'Hola, te escribo para confirmar la reunión de mañana a las diez con el equipo de diseño'
})
export const finishing = shot({
  phase: 'finishing',
  status: 'Finishing…',
  words: 'Nos vemos mañana'
})
export const notice = defineFixture({
  width: 440,
  render: () => (
    <DictationOverlayPill
      presentation={null}
      notice={{ text: 'Copied to the clipboard. Paste it where you want it.', dark: false }}
    />
  )
})
