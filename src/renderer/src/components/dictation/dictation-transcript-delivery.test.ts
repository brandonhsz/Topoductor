// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SystemDictationRefusal } from '../../../../shared/speech/dictation/system-dictation-types'
import { createDictationTranscriptDelivery } from './dictation-transcript-delivery'

const target = { kind: 'system' } as const
let typed: string[] = []
let refusal: SystemDictationRefusal | null = null
const writeClipboardText = vi.fn((_text: string) => Promise.resolve())
const notice = vi.fn(() => Promise.resolve())

beforeEach(() => {
  typed = []
  refusal = null
  vi.stubGlobal('api', {
    ui: { writeClipboardText },
    systemDictation: {
      notice,
      type: (text: string) => {
        if (refusal === null) {
          typed.push(text)
        }
        return Promise.resolve({ refusal })
      }
    }
  })
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

describe('dictating into another app', () => {
  it('writes the whole dictation at once when it ends', async () => {
    const deliver = createDictationTranscriptDelivery()
    deliver('Hola qué tal estás.', target)
    deliver('Nos vemos mañana.', target)
    await deliver.settled()
    expect(typed).toEqual([])
    deliver.releaseHeld()
    expect(await deliver.settled()).toBe(true)
    expect(typed).toEqual(['Hola qué tal estás. Nos vemos mañana.'])
  })

  it('writes nothing once the user cancels', async () => {
    const deliver = createDictationTranscriptDelivery()
    deliver('mejor no', target)
    deliver.discardHeld()
    deliver.releaseHeld()
    await deliver.settled()
    expect(typed).toEqual([])
    expect(writeClipboardText).not.toHaveBeenCalled()
  })

  it('copies what the app refused and says so on the pill', async () => {
    refusal = 'focus-changed'
    const deliver = createDictationTranscriptDelivery()
    deliver('uno dos tres.', target)
    deliver.releaseHeld()
    expect(await deliver.settled()).toBe(false)
    expect(writeClipboardText).toHaveBeenLastCalledWith('uno dos tres.')
    expect(notice).toHaveBeenCalled()
  })

  it('writes the cleaned words when AI cleanup is on', async () => {
    const deliver = createDictationTranscriptDelivery(true)
    deliver('hola que tal', target)
    deliver.releaseHeld('Hola, ¿qué tal?')
    await deliver.settled()
    expect(typed).toEqual(['Hola, ¿qué tal?'])
  })
})
