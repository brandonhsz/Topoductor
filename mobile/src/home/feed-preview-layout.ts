import { useEffect, useState } from 'react'

const REVEAL_DELAY_MS = 150

/** True from the first render `value` is, for the rest of the mount. */
export function useLatch(value: boolean): boolean {
  const [latched, setLatched] = useState(value)
  if (value && !latched) {
    setLatched(true)
  }
  return latched || value
}

/** True once `started` has held for `ms`, for the rest of the mount. */
export function useWaitOver(started: boolean, ms: number): boolean {
  const [over, setOver] = useState(false)
  useEffect(() => {
    if (!started || over) {
      return undefined
    }
    const timer = setTimeout(() => setOver(true), ms)
    return () => clearTimeout(timer)
  }, [started, over, ms])
  return over
}

/** Placeholders keep their room invisibly at first, so a fast or cached load never flashes them. */
export function useDelayedReveal(waiting: boolean): boolean {
  const [revealed, setRevealed] = useState(false)
  useEffect(() => {
    if (!waiting || revealed) {
      return undefined
    }
    const timer = setTimeout(() => setRevealed(true), REVEAL_DELAY_MS)
    return () => clearTimeout(timer)
  }, [waiting, revealed])
  return revealed
}
