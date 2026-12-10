import { useEffect, useRef, useState } from 'react'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { useTranslate } from '@/i18n/use-translate'
import { usePrefersReducedMotion } from '@/hooks/theme/usePrefersReducedMotion'
import type { BrainPage } from '../../../../../../shared/brain/brain-types'
import { brainScopeLabel } from '../brain-scope-label'
import { CONSTELLATION_SHAPES, type ConstellationShape } from './brain-constellation-figures'
import { constellationOf } from './brain-constellation-model'
import {
  BrainConstellationScene,
  CONSTELLATION_WAITING_COLOR,
  type ConstellationHover
} from './brain-constellation-scene'

/** The brain as a night sky: every page a star, all of them drawing one figure you can turn. */
export function BrainConstellationDialog({
  open,
  onOpenChange,
  pages,
  waiting
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  pages: readonly BrainPage[]
  waiting: number
}): React.JSX.Element {
  const t = useTranslate()
  const still = usePrefersReducedMotion()
  const [canvas, setCanvas] = useState<HTMLCanvasElement | null>(null)
  const [shape, setShape] = useState<ConstellationShape>('brain')
  const [spin, setSpin] = useState(true)
  const [hover, setHover] = useState<ConstellationHover>(null)
  const [now] = useState(() => Date.now())
  const scene = useRef<BrainConstellationScene | null>(null)
  const { stars, legend } = constellationOf(pages, now)

  useEffect(() => {
    if (!canvas) {
      return
    }
    const mounted = new BrainConstellationScene(canvas, still, setHover)
    scene.current = mounted
    return () => {
      mounted.dispose()
      scene.current = null
    }
  }, [canvas, still])

  useEffect(() => {
    scene.current?.setStars(stars)
    scene.current?.setWaiting(waiting)
  }, [canvas, stars, waiting])

  useEffect(() => {
    scene.current?.setShape(shape)
  }, [canvas, shape])

  useEffect(() => {
    if (scene.current) {
      scene.current.spin = spin && !still
    }
  }, [canvas, spin, still])

  const shapeLabel: Record<ConstellationShape, string> = {
    brain: t('settings.brain.constellation.brain', 'Brain'),
    galaxy: t('settings.brain.constellation.galaxy', 'Galaxy'),
    planet: t('settings.brain.constellation.planet', 'Planet')
  }
  const hovered = hover ? pages.find((page) => page.id === hover.id) : undefined

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {/* The sky covers the whole window, so the frosted scrim is never seen; its blur cost 30+ fps. */}
      <DialogContent size="flush" surface="media-canvas" overlayClassName="backdrop-blur-none">
        <div className="absolute inset-0 bg-[radial-gradient(120%_90%_at_50%_45%,#0d1030_0%,#070818_45%,#05060d_100%)] text-[#e9ebff]">
          <canvas
            ref={setCanvas}
            aria-hidden
            className="absolute inset-0 size-full cursor-grab touch-none active:cursor-grabbing"
          />
          <div className="pointer-events-none absolute top-14 left-8">
            <DialogTitle asChild>
              <h2 className="text-2xl font-semibold tracking-tight text-[#e9ebff]">
                {t('settings.brain.title', 'Second Brain')}
              </h2>
            </DialogTitle>
            <DialogDescription asChild>
              <p className="mt-1 text-sm text-[#8d92b8]">
                {t('settings.brain.constellation.count', '{{count}} pages', {
                  count: pages.length
                })}
                {waiting > 0 ? (
                  <span style={{ color: CONSTELLATION_WAITING_COLOR }}>
                    {' · '}
                    {t('settings.brain.constellation.waiting', '{{count}} waiting', {
                      count: waiting
                    })}
                  </span>
                ) : null}
              </p>
            </DialogDescription>
          </div>
          <div
            role="group"
            aria-label={t('settings.brain.constellation.figure', 'Figure')}
            className="absolute top-12 right-8 flex gap-1 rounded-xl border border-white/10 bg-[#0e1020]/60 p-1 backdrop-blur-md"
          >
            {CONSTELLATION_SHAPES.map((option) => (
              <button
                key={option}
                type="button"
                aria-pressed={shape === option}
                onClick={() => setShape(option)}
                className="min-h-8 rounded-lg px-3 text-[13px] text-[#8d92b8] transition-colors hover:text-[#e9ebff] aria-pressed:bg-white/10 aria-pressed:text-[#e9ebff]"
              >
                {shapeLabel[option]}
              </button>
            ))}
          </div>
          {legend.length > 0 ? (
            <div className="absolute bottom-8 left-8 hidden max-w-80 flex-col gap-1.5 rounded-xl border border-white/10 bg-[#0e1020]/60 px-3.5 py-3 text-[13px] backdrop-blur-md sm:flex">
              {legend.map((entry) => (
                <div key={entry.scope} className="flex items-center gap-2 whitespace-nowrap">
                  <span
                    className="size-2 shrink-0 rounded-full"
                    style={{ background: entry.color, boxShadow: `0 0 8px ${entry.color}` }}
                  />
                  <span className="truncate">{brainScopeLabel(entry.scope, t)}</span>
                  <span className="ml-auto pl-3 text-[#8d92b8] tabular-nums">{entry.count}</span>
                </div>
              ))}
            </div>
          ) : (
            <p className="absolute inset-x-0 bottom-8 text-center text-sm text-[#8d92b8]">
              {t('settings.brain.constellation.empty', 'Every page you save becomes a star here.')}
            </p>
          )}
          {still ? null : (
            <label className="absolute right-8 bottom-8 flex items-center gap-2 text-[13px] text-[#8d92b8]">
              <input
                type="checkbox"
                checked={spin}
                onChange={(event) => setSpin(event.target.checked)}
                className="size-3.5 accent-[#9aa4ff]"
              />
              {t('settings.brain.constellation.spin', 'Turn slowly')}
            </label>
          )}
          {hover && hovered ? (
            <div
              className="pointer-events-none absolute w-64 rounded-xl border border-white/10 bg-[#0e1020]/75 px-3.5 py-3 backdrop-blur-md"
              style={{ left: Math.max(12, hover.x + 16), top: Math.max(12, hover.y + 16) }}
            >
              <p className="text-sm leading-snug font-medium text-[#e9ebff]">{hovered.title}</p>
              <p className="mt-1.5 line-clamp-3 text-xs text-[#c7cbe8]">{hovered.body}</p>
              <p
                className="mt-1.5 text-2xs"
                style={{ color: stars.find((star) => star.id === hovered.id)?.color }}
              >
                {brainScopeLabel(hovered.scope, t)}
              </p>
            </div>
          ) : null}
        </div>
      </DialogContent>
    </Dialog>
  )
}
