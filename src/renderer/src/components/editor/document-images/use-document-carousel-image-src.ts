import { useEffect, useEffectEvent, useState } from 'react'
import { documentResourceAccess } from '@/lib/files/access/local-file-access'
import {
  resolveDocumentCarouselSrc,
  type MarkdownCarouselImageContext
} from './markdown-image-carousel-export'
import { loadLocalImageSrc, useLocalImageSrc } from './useLocalImageSrc'

export type DocumentCarouselImageStatus = 'loading' | 'ready' | 'failed'

/** A slide's display URL, plus whether its read settled empty so the slide can stop waiting. */
export function useDocumentCarouselImageSrc(
  imageSrc: string,
  imageContext: MarkdownCarouselImageContext
): { src: string | undefined; status: DocumentCarouselImageStatus } {
  const { filePath, runtimeContext } = imageContext
  const resolvedSrc = resolveDocumentCarouselSrc(imageSrc, imageContext)
  const access = documentResourceAccess(filePath)
  const src = useLocalImageSrc(
    resolvedSrc ?? undefined,
    filePath,
    undefined,
    runtimeContext,
    access
  )
  const [missingSrc, setMissingSrc] = useState<string | null>(null)
  // The hook above owns the lease and cache; this deduplicated read only reports an empty result.
  const probe = useEffectEvent((rawSrc: string) =>
    loadLocalImageSrc(rawSrc, filePath, undefined, runtimeContext, access)
  )

  useEffect(() => {
    if (!resolvedSrc) {
      return
    }
    let cancelled = false
    void probe(resolvedSrc)
      .catch(() => null)
      .then((url) => {
        if (!cancelled) {
          setMissingSrc(url ? null : resolvedSrc)
        }
      })
    return () => {
      cancelled = true
    }
  }, [resolvedSrc, filePath])

  if (!resolvedSrc || runtimeContext === null) {
    return { src: undefined, status: 'failed' }
  }
  if (src) {
    return { src, status: 'ready' }
  }
  return { src: undefined, status: missingSrc === resolvedSrc ? 'failed' : 'loading' }
}
