import { createContext, useContext, useLayoutEffect, useRef } from 'react'

/** What a second tap on this screen's open tab can do, in the order it came up. */
type SecondTabTaps = Set<() => void>

const SecondTabTapsContext = createContext<SecondTabTaps | null>(null)

/** Answers a second tap on the tab this is under. Null leaves it to what is underneath. */
export function useSecondTabTap(answer: (() => void) | null): void {
  const taps = useContext(SecondTabTapsContext)
  const latest = useRef(answer)
  useLayoutEffect(() => {
    latest.current = answer
  })
  const answers = answer !== null
  useLayoutEffect(() => {
    if (!taps || !answers) {
      return undefined
    }
    const tap = () => latest.current?.()
    taps.add(tap)
    return () => {
      taps.delete(tap)
    }
  }, [taps, answers])
}
