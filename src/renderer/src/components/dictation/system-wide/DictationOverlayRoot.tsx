import { Check, Loader2, X } from 'lucide-react'
import { useEffect, useLayoutEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import type {
  SystemDictationOverlayHost,
  SystemDictationOverlayState,
  SystemDictationPresentation
} from '../../../../../shared/speech/dictation/system-dictation-types'
import { DictationGrapes } from '../DictationGrapes'

declare global {
  // oxlint-disable-next-line typescript/consistent-type-definitions -- Window merging needs an interface.
  interface Window {
    dictationOverlayHost: SystemDictationOverlayHost
  }
}

function OverlayControls({
  presentation,
  children
}: {
  presentation: SystemDictationPresentation
  children: React.ReactNode
}) {
  const { phase, level, finishLabel, cancelLabel } = presentation
  return (
    <>
      <Button
        type="button"
        variant="ghost"
        size="icon-xs-round"
        aria-label={cancelLabel}
        onClick={() => void window.dictationOverlayHost.act('cancel')}
      >
        <X className="size-3.5" />
      </Button>
      <DictationGrapes level={level} active={phase === 'recording'} />
      {children}
      {phase === 'recording' ? (
        <Button
          type="button"
          size="icon-xs-round"
          aria-label={finishLabel}
          onClick={() => void window.dictationOverlayHost.act('finish')}
        >
          <Check className="size-3.5" strokeWidth={2.5} />
        </Button>
      ) : (
        <Loader2 className="mr-1 size-3.5 shrink-0 animate-spin text-muted-foreground" />
      )}
    </>
  )
}

/** One pill for every state, so it never jumps while the user reads their own words in another app. */
export function DictationOverlayPill({ presentation, notice }: SystemDictationOverlayState) {
  const words = presentation?.words
  const text = notice ? (
    <span role="status" className="min-w-0 flex-1 truncate px-1">
      {notice.text}
    </span>
  ) : words ? (
    <span className="flex h-6 min-w-0 flex-1 items-center justify-end overflow-hidden whitespace-nowrap [mask-image:linear-gradient(to_right,transparent,black_24px)]">
      <span className="shrink-0">{words}</span>
    </span>
  ) : (
    <span role="status" className="min-w-0 flex-1 truncate text-muted-foreground">
      {presentation?.status}
    </span>
  )
  return (
    <div className="flex h-10 w-full items-center gap-2 rounded-full border border-border bg-popover px-2 text-[13px] text-popover-foreground shadow-floating">
      {presentation ? <OverlayControls presentation={presentation}>{text}</OverlayControls> : text}
    </div>
  )
}

export function DictationOverlayRoot() {
  const [state, setState] = useState<SystemDictationOverlayState | null>(null)
  useEffect(() => {
    let superseded = false
    const stop = window.dictationOverlayHost.onState((next) => {
      superseded = true
      setState(next)
    })
    void window.dictationOverlayHost.getState().then((initial) => {
      if (!superseded) {
        setState(initial)
      }
    })
    return () => {
      superseded = true
      stop()
    }
  }, [])
  const dark = state?.presentation?.dark ?? state?.notice?.dark ?? false
  useLayoutEffect(() => {
    document.documentElement.classList.toggle('dark', dark)
  }, [dark])
  return state ? (
    <div className="flex h-screen items-center p-3">
      <DictationOverlayPill {...state} />
    </div>
  ) : null
}
