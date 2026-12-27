import { useEffect } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import { appendDictationText } from '../../../../../shared/speech/dictation/dictation-transcript-spacing'
import { useDictationMeter } from '../dictation-meter-store'

// The pill shows only the newest words; the whole dictation would be resent with every change.
const SHOWN_WORDS_LENGTH = 200

/** Keeps main's floating pill showing this dictation. */
export function SystemDictationPublisher({
  captureLive,
  cleaning
}: {
  captureLive: boolean
  cleaning: boolean
}): null {
  const t = useTranslate()
  const phase = useAppStoreKey('dictationState')
  const liveText = useAppStoreKey('liveText')
  const meter = useDictationMeter()
  const recording = phase === 'listening' || (phase === 'starting' && captureLive)
  const finishing = phase === 'stopping'
  const status = cleaning
    ? t('components.dictation.DictationIndicator.cleaningUp', 'Cleaning up…')
    : finishing
      ? t('auto.components.dictation.DictationIndicator.finishing', 'Finishing…')
      : t('auto.components.dictation.DictationIndicator.listening', 'Listening…')
  const words = appendDictationText(liveText.committed, liveText.tentative.trim()).slice(
    -SHOWN_WORDS_LENGTH
  )
  const finishLabel = t('auto.components.dictation.DictationIndicator.finish', 'Finish')
  const cancelLabel = t('auto.components.dictation.DictationIndicator.cancel', 'Cancel')
  const level = recording ? meter.level : 0

  useEffect(() => {
    void window.api.systemDictation.present({
      phase: finishing ? 'finishing' : 'recording',
      words: cleaning ? '' : words,
      status,
      level,
      dark: document.documentElement.classList.contains('dark'),
      finishLabel,
      cancelLabel
    })
  }, [finishing, cleaning, words, status, level, finishLabel, cancelLabel])

  return null
}
