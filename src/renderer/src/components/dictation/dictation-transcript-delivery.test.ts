// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SystemDictationRefusal } from '../../../../shared/speech/dictation/system-dictation-types'
import { createDictationTranscriptDelivery } from './dictation-transcript-delivery'

const target = { kind: 'system' } as const
let screen = ''
let refusal: SystemDictationRefusal | null = null
const writeClipboardText = vi.fn((_text: string) => Promise.resolve())
const notice = vi.fn(() => Promise.resolve())

beforeEach(() => {
  vi.useFakeTimers()
  screen = ''
  refusal = null
  vi.stubGlobal('api', {
    ui: { writeClipboardText },
    systemDictation: {
      notice,
      type: (text: string) => {
        if (refusal === null) {
          screen += text
        }
        return Promise.resolve({ refusal })
      }
    }
  })
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

describe('dictating into another app', () => {
  it('types words as they are heard, once each, across phrases', async () => {
    const deliver = createDictationTranscriptDelivery()
    deliver.preview('Hola qué', target)
    await deliver.settled()
    expect(screen).toBe('Hola')
    deliver.preview('Hola qué tal est', target)
    deliver('Hola qué tal estás.', target)
    deliver.preview('Nos vemos ma', target)
    deliver('Nos vemos mañana.', target)
    await deliver.settled()
    expect(screen).toBe('Hola qué tal estás. Nos vemos mañana.')
    expect(deliver.landedText()).toBe(screen)
  })

  it('types the last word once speech pauses, but not after a cancel', async () => {
    const deliver = createDictationTranscriptDelivery()
    deliver.preview('uno dos', target)
    await vi.advanceTimersByTimeAsync(1500)
    expect(screen).toBe('uno dos')
    deliver.preview('uno dos tres', target)
    deliver.endPreview()
    await vi.advanceTimersByTimeAsync(5000)
    expect(screen).toBe('uno dos')
  })

  it('keeps everything after a refusal on the clipboard, even if focus comes back', async () => {
    const deliver = createDictationTranscriptDelivery()
    deliver.preview('uno dos', target)
    await deliver.settled()
    refusal = 'focus-changed'
    deliver('uno dos tres.', target)
    await deliver.settled()
    refusal = null
    deliver('Cuatro.', target)
    expect(await deliver.settled()).toBe(false)
    expect(screen).toBe('uno')
    expect(writeClipboardText).toHaveBeenLastCalledWith('dos tres. Cuatro.')
    expect(notice).toHaveBeenCalled()
  })

  it('waits for AI cleanup instead of typing live', async () => {
    const deliver = createDictationTranscriptDelivery(true)
    deliver.preview('hola que tal', target)
    deliver('hola que tal', target)
    await deliver.settled()
    expect(screen).toBe('')
    deliver.releaseHeld('Hola, ¿qué tal?')
    await deliver.settled()
    expect(screen).toBe('Hola, ¿qué tal?')
  })
})
