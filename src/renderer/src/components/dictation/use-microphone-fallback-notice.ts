import { useCallback, useRef } from 'react'
import { showMicrophoneFallbackToast } from './dictation-toasts'

/** Push-to-talk restarts per utterance; reports a missing preferred microphone once per preference. */
export function useMicrophoneFallbackNotice(): (
  fellBack: boolean,
  preferredDeviceId: string | null,
  muted: boolean
) => void {
  const notifiedForRef = useRef<string | null>(null)
  return useCallback((fellBack, preferredDeviceId, muted) => {
    if (!fellBack) {
      notifiedForRef.current = null
    } else if (!muted && notifiedForRef.current !== preferredDeviceId) {
      notifiedForRef.current = preferredDeviceId
      showMicrophoneFallbackToast()
    }
  }, [])
}
