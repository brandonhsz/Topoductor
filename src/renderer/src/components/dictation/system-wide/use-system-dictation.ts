import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import { useAppStore } from '@/store'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import type {
  SystemDictationAction,
  SystemDictationApp,
  SystemDictationMenuRequest,
  SystemDictationRefusal
} from '../../../../../shared/speech/dictation/system-dictation-types'
import type { SystemDictationStart } from '../dictation-context'
import { openVoiceSettings } from '../dictation-toasts'
import { playDictationChime } from './dictation-chime'
import { showSystemDictationNotice } from './system-dictation-notice'

type SystemDictationHandlers = {
  isUnderway: () => boolean
  /** Resolves once recording is under way, or didn't start. */
  start: (target: SystemDictationStart) => Promise<void>
  stop: () => void
  cancel: () => void
}

function refusalText(refusal: SystemDictationRefusal, t: Translate): string {
  switch (refusal) {
    case 'permission':
      return t(
        'components.dictation.systemWide.permission',
        'Allow Topo to control the keyboard in your system settings, then try again.'
      )
    case 'unsupported':
      return t(
        'components.dictation.systemWide.unsupported',
        "This desktop doesn't let Topo type into other apps."
      )
    case 'elevated':
    case 'focus-changed':
    case 'failed':
      return t('components.dictation.systemWide.failed', "Topo couldn't start dictating here.")
  }
}

function chime(cue: 'start' | 'end'): void {
  if (useAppStore.getState().settings?.voice?.systemWideSounds !== false) {
    playDictationChime(cue)
  }
}

function answerMenu(request: SystemDictationMenuRequest): void {
  if (request === 'open-settings') {
    openVoiceSettings()
    return
  }
  const { settings, updateSettings } = useAppStore.getState()
  if (settings?.voice) {
    const { voice } = settings
    void updateSettings({
      voice: {
        ...voice,
        systemWidePillOnlyWhileDictating: !voice.systemWidePillOnlyWhileDictating
      }
    })
  }
}

/** Runs the dictations main's global shortcut asks for; true while one is on. */
export function useSystemDictation(handlers: SystemDictationHandlers): boolean {
  const t = useTranslate()
  const [active, setActive] = useState(false)
  const phase = useAppStoreKey('dictationState')
  // The user ended this one, so an early end is no failure to start.
  const endedByUserRef = useRef(false)

  // Told outright, not from an effect's cleanup: StrictMode's extra one would end a dictation as it starts.
  const end = (): void => {
    setActive(false)
    void window.api.systemDictation.present(null)
  }

  const onStart = useEffectEvent(async (app: SystemDictationApp | null) => {
    if (handlers.isUnderway()) {
      // The same shortcut also finishes a dictation started inside Topo.
      handlers.stop()
      await window.api.systemDictation.present(null)
      return
    }
    endedByUserRef.current = false
    setActive(true)
    chime('start')
    await handlers.start({ app })
    if (useAppStore.getState().dictationState !== 'idle') {
      return
    }
    end()
    if (!endedByUserRef.current) {
      showSystemDictationNotice(
        t(
          'components.dictation.systemWide.notStarted',
          "Dictation didn't start. Open Topo to see why."
        )
      )
    }
  })
  const onAction = useEffectEvent((action: SystemDictationAction) => {
    endedByUserRef.current = true
    if (action === 'finish') {
      handlers.stop()
    } else {
      chime('end')
      handlers.cancel()
    }
  })
  const onRefused = useEffectEvent((refusal: SystemDictationRefusal) =>
    showSystemDictationNotice(refusalText(refusal, t))
  )
  useEffect(() => {
    const api = window.api.systemDictation
    void api.attach()
    const stops = [
      api.onStart((app) => void onStart(app)),
      api.onAction((action) => onAction(action)),
      api.onRefused((refusal) => onRefused(refusal)),
      api.onMenuRequest(answerMenu)
    ]
    return () => {
      for (const stop of stops) {
        stop()
      }
    }
  }, [])

  useEffect(() => {
    if (active && phase === 'stopping') {
      chime('end')
    }
  }, [active, phase])

  const onPhaseLeft = useEffectEvent(() => {
    const next = useAppStore.getState().dictationState
    if (next === 'error') {
      // Topo's own pill keeps the recording and offers Retry.
      showSystemDictationNotice(
        t('components.dictation.systemWide.retryInTopo', 'Not transcribed. Open Topo to retry.')
      )
    }
    if (next === 'idle' || next === 'error') {
      end()
    }
  })
  const underway = active && phase !== 'idle' && phase !== 'error'
  const wasUnderwayRef = useRef(false)
  useEffect(() => {
    if (wasUnderwayRef.current && !underway) {
      onPhaseLeft()
    }
    wasUnderwayRef.current = underway
  }, [underway])

  return active
}
