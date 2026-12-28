import { describe, expect, it } from 'vitest'
import { expandDictationSnippets } from './dictation-snippets'

const snippets = [
  { trigger: 'mi correo', text: 'ana@example.com' },
  { trigger: 'mi correo del trabajo', text: 'ana@work.example' },
  { trigger: 'dirección', text: 'Calle 1 #2' }
]

describe('expandDictationSnippets', () => {
  it('expands triggers inside a sentence and keeps its punctuation', () => {
    expect(expandDictationSnippets('Escríbeme a mi correo, por favor.', snippets)).toBe(
      'Escríbeme a ana@example.com, por favor.'
    )
  })

  it('drops the punctuation the speech model puts around a trigger said alone', () => {
    expect(expandDictationSnippets('¿Mi correo?', snippets)).toBe('ana@example.com')
  })

  it('ignores case, accents and spacing, and prefers the longest trigger', () => {
    expect(expandDictationSnippets('Va: Mi  Correo del trabajo y direccion.', snippets)).toBe(
      'Va: ana@work.example y Calle 1 #2.'
    )
  })

  it('leaves words that only contain a trigger, and text it does not expand', () => {
    expect(expandDictationSnippets('Las direcciones 👍 y ñandú', snippets)).toBe(
      'Las direcciones 👍 y ñandú'
    )
    expect(expandDictationSnippets('hola', undefined)).toBe('hola')
  })

  it('does not read $ or regex characters as patterns', () => {
    expect(expandDictationSnippets('usa c++ hoy', [{ trigger: 'c++', text: '$& $1' }])).toBe(
      'usa $& $1 hoy'
    )
  })
})
