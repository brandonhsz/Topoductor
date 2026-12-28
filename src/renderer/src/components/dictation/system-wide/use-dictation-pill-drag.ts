import { useRef, type MouseEvent, type PointerEvent } from 'react'

// A click's jitter must not move the pill.
const DRAG_THRESHOLD_PX = 4

type Grab = { pointerId: number; x: number; y: number; screenX: number; screenY: number }

/** Drags the pill's window by any part of it, buttons included; only a press that stays put is a click. */
export function useDictationPillDrag() {
  const grabRef = useRef<Grab | null>(null)
  const movedRef = useRef(false)
  const end = (): void => {
    if (grabRef.current && movedRef.current) {
      void window.dictationOverlayHost.endDrag()
    }
    grabRef.current = null
  }
  return {
    onPointerDown: (event: PointerEvent<HTMLElement>): void => {
      if (event.button !== 0 || grabRef.current) {
        return
      }
      movedRef.current = false
      grabRef.current = {
        pointerId: event.pointerId,
        x: Math.round(event.clientX),
        y: Math.round(event.clientY),
        screenX: event.screenX,
        screenY: event.screenY
      }
    },
    onPointerMove: (event: PointerEvent<HTMLElement>): void => {
      const grab = grabRef.current
      if (event.pointerId !== grab?.pointerId) {
        return
      }
      if (!movedRef.current) {
        // The window follows the pointer, so only screen points tell how far it went.
        const distance = Math.hypot(event.screenX - grab.screenX, event.screenY - grab.screenY)
        if (distance < DRAG_THRESHOLD_PX) {
          return
        }
        movedRef.current = true
        event.currentTarget.setPointerCapture(event.pointerId)
      }
      void window.dictationOverlayHost.drag({ x: grab.x, y: grab.y })
    },
    onPointerUp: end,
    onPointerCancel: end,
    onLostPointerCapture: end,
    onClickCapture: (event: MouseEvent<HTMLElement>): void => {
      if (movedRef.current) {
        event.stopPropagation()
      }
    }
  }
}
