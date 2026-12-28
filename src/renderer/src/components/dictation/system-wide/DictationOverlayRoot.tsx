import { Check, Loader2, Mic, X } from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import type {
  SystemDictationOverlayHost,
  SystemDictationOverlayState
} from '../../../../../shared/speech/dictation/system-dictation-types'
import { DictationGrapes } from '../DictationGrapes'
import { useDictationPillDrag } from './use-dictation-pill-drag'

declare global {
  // oxlint-disable-next-line typescript/consistent-type-definitions -- Window merging needs an interface.
  interface Window {
    dictationOverlayHost: SystemDictationOverlayHost
  }
}

const PILL =
  'flex w-max items-center rounded-full border border-border bg-popover text-popover-foreground shadow-floating'

/** Small while it waits, and unmistakably recording once it is. It never shows the words themselves. */
export function DictationOverlayPill({
  phase,
  level,
  notice,
  labels
}: SystemDictationOverlayState) {
  if (notice && phase === 'idle') {
    return (
      <div role="status" className={`${PILL} h-9 px-4 text-[13px]`}>
        {notice}
      </div>
    )
  }
  if (phase === 'idle') {
    return (
      <button
        type="button"
        aria-label={labels.start}
        title={labels.start}
        onClick={() => void window.dictationOverlayHost.act('start')}
        className={`${PILL} h-6 px-4 text-muted-foreground transition-colors hover:text-foreground`}
      >
        <Mic className="size-3.5" />
      </button>
    )
  }
  const recording = phase === 'recording'
  return (
    <div className={`${PILL} h-10 gap-2 px-2`}>
      <Button
        type="button"
        variant="ghost"
        size="icon-xs-round"
        aria-label={labels.cancel}
        onClick={() => void window.dictationOverlayHost.act('cancel')}
      >
        <X className="size-3.5" />
      </Button>
      {recording ? (
        <span className="size-2 shrink-0 animate-pulse rounded-full bg-destructive motion-reduce:animate-none" />
      ) : null}
      <DictationGrapes level={level} active={recording} />
      {recording ? (
        <Button
          type="button"
          size="icon-xs-round"
          aria-label={labels.finish}
          onClick={() => void window.dictationOverlayHost.act('finish')}
        >
          <Check className="size-3.5" strokeWidth={2.5} />
        </Button>
      ) : (
        <Loader2 className="mx-1 size-3.5 shrink-0 animate-spin text-muted-foreground" />
      )}
    </div>
  )
}

function DraggablePill(state: SystemDictationOverlayState) {
  const frameRef = useRef<HTMLDivElement>(null)
  const drag = useDictationPillDrag()
  useLayoutEffect(() => {
    const frame = frameRef.current
    if (!frame) {
      return
    }
    const observer = new ResizeObserver(() => {
      const { width, height } = frame.getBoundingClientRect()
      void window.dictationOverlayHost.fit({ width: Math.ceil(width), height: Math.ceil(height) })
    })
    observer.observe(frame)
    return () => observer.disconnect()
  }, [])
  return (
    <div
      ref={frameRef}
      className="w-max p-2"
      onContextMenu={(event) => {
        event.preventDefault()
        void window.dictationOverlayHost.openMenu()
      }}
      {...drag}
    >
      <DictationOverlayPill {...state} />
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
  return state ? <DraggablePill {...state} /> : null
}
