import { describe, expect, it } from 'vitest'
import { dictationToneFor } from './dictation-tone'

const rules = [
  { app: 'whatsapp', tone: 'very-casual' as const },
  { app: 'Gmail', tone: 'formal' as const },
  { app: '  ', tone: 'casual' as const }
]

describe('dictationToneFor', () => {
  it('matches the app by name or by window title', () => {
    expect(dictationToneFor(rules, { name: 'WhatsApp', title: '' })).toBe('very-casual')
    expect(dictationToneFor(rules, { name: 'chrome', title: 'Recibidos - Gmail' })).toBe('formal')
  })

  it('has no tone for other apps, blank rules or a hidden app', () => {
    expect(dictationToneFor(rules, { name: 'notepad', title: 'x' })).toBeUndefined()
    expect(dictationToneFor(rules, null)).toBeUndefined()
  })
})
