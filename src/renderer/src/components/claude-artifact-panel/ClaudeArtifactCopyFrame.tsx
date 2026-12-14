import { useLayoutEffect, useRef, useState } from 'react'
import { cn } from '@/lib/class-names'
import { useWebviewDragPassthroughActive } from '../browser-pane/host-guest/drag/use-webview-drag-passthrough-active'

// The width a thumbnail lays the page out at before scaling it down, like a laptop window.
const THUMBNAIL_LAYOUT_WIDTH = 1280

/** The copy keeps its own origin (the artifact store's), never Topo's, so it may keep storage. */
function copySandbox(src: string): string {
  let sameOrigin = false
  try {
    sameOrigin = new URL(src).origin === window.location.origin
  } catch {
    sameOrigin = true
  }
  return [
    'allow-scripts',
    'allow-forms',
    'allow-modals',
    'allow-popups',
    'allow-popups-to-escape-sandbox',
    'allow-downloads',
    ...(sameOrigin ? [] : ['allow-same-origin'])
  ].join(' ')
}

/** A copied page from the artifact store: full size and usable, or a passive scaled thumbnail. */
export function ClaudeArtifactCopyFrame({
  src,
  title,
  thumbnail = false,
  className
}: {
  src: string
  title: string
  thumbnail?: boolean
  className?: string
}): React.JSX.Element {
  const boxRef = useRef<HTMLDivElement | null>(null)
  const [fit, setFit] = useState({ scale: 0, height: 0 })
  const dragPassthrough = useWebviewDragPassthroughActive()
  useLayoutEffect(() => {
    const box = boxRef.current
    if (!thumbnail || !box) {
      return
    }
    const measure = (): void => {
      const scale = box.clientWidth / THUMBNAIL_LAYOUT_WIDTH
      setFit({ scale, height: scale > 0 ? box.clientHeight / scale : 0 })
    }
    measure()
    if (typeof ResizeObserver === 'undefined') {
      return
    }
    const observer = new ResizeObserver(measure)
    observer.observe(box)
    return () => observer.disconnect()
  }, [thumbnail])
  const frame = (
    // White like a browser tab: a page that sets no background assumes one.
    <iframe
      src={src}
      title={title}
      sandbox={copySandbox(src)}
      referrerPolicy="no-referrer"
      {...(thumbnail
        ? { tabIndex: -1, 'aria-hidden': true, loading: 'lazy' as const }
        : { allow: 'clipboard-write; fullscreen' })}
      className={cn('block border-0 bg-white', thumbnail ? 'origin-top-left' : 'size-full')}
      style={
        thumbnail
          ? {
              width: THUMBNAIL_LAYOUT_WIDTH,
              height: fit.height,
              transform: `scale(${fit.scale})`,
              pointerEvents: 'none'
            }
          : { pointerEvents: dragPassthrough ? 'none' : undefined }
      }
    />
  )
  return thumbnail ? (
    <div ref={boxRef} className={cn('relative overflow-hidden', className)}>
      {frame}
    </div>
  ) : (
    <div className={cn('relative min-h-0 flex-1', className)}>{frame}</div>
  )
}
