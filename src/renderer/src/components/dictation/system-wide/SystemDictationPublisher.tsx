import { useEffect } from 'react'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import { useDictationMeter } from '../dictation-meter-store'

/** Keeps main's floating pill showing how this dictation is going. */
export function SystemDictationPublisher(): null {
  const finishing = useAppStoreKey('dictationState') === 'stopping'
  const { level } = useDictationMeter()
  useEffect(() => {
    void window.api.systemDictation.present(
      finishing ? { phase: 'finishing', level: 0 } : { phase: 'recording', level }
    )
  }, [finishing, level])
  return null
}
