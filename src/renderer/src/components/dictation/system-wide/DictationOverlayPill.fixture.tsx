import { defineFixture } from '../../../component-fixtures/component-fixture'
import type { SystemDictationOverlayState } from '../../../../../shared/speech/dictation/system-dictation-types'
import { DictationOverlayPill } from './DictationOverlayRoot'

const shot = (change: Partial<SystemDictationOverlayState>) =>
  defineFixture({
    width: 440,
    render: () => (
      <DictationOverlayPill
        phase="idle"
        level={0}
        notice={null}
        labels={{ start: 'Dictate', finish: 'Finish', cancel: 'Cancel' }}
        {...change}
      />
    )
  })

export const idle = shot({})
export const recording = shot({ phase: 'recording', level: 0.6 })
export const finishing = shot({ phase: 'finishing' })
export const notice = shot({ notice: 'Copied to the clipboard. Paste it where you want it.' })
