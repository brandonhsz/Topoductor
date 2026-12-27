import { describe, expect, it } from 'vitest'
import { dictationLiveAddition } from './dictation-live-addition'

function typeAll(updates: string[], final: string): string {
  let typed = ''
  let screen = ''
  for (const [text, settled] of [
    ...updates.map((u) => [u, false] as const),
    [final, true] as const
  ]) {
    const next = dictationLiveAddition(typed, text, settled)
    screen += next.addition
    typed = next.typed
  }
  return screen
}

describe('dictationLiveAddition', () => {
  it('types growing text once, holding back the word still being spelled', () => {
    expect(dictationLiveAddition('', 'Hola qué ta', false)).toEqual({
      addition: 'Hola qué',
      typed: 'Hola qué'
    })
    expect(typeAll(['Hola', 'Hola qué ta', 'Hola qué tal est'], 'Hola qué tal estás.')).toBe(
      'Hola qué tal estás.'
    )
  })

  it('types nothing for a lone unfinished word', () => {
    expect(dictationLiveAddition('', 'Ho', false)).toEqual({ addition: '', typed: '' })
  })

  it('never repeats words when earlier ones are revised', () => {
    expect(typeAll(['abre el pull request ahora'], 'Abre el pull request, ahora mismo.')).toBe(
      'abre el pull request ahora mismo.'
    )
  })

  it('adds nothing when a revision is no longer than what was typed', () => {
    expect(dictationLiveAddition('uno dos', 'Uno', true)).toEqual({
      addition: '',
      typed: 'uno dos'
    })
  })

  it('continues a word that had settled half spelled', () => {
    const half = dictationLiveAddition('', 'la trans', true)
    expect(dictationLiveAddition(half.typed, 'la transcripción', true).addition).toBe('cripción')
  })
})
