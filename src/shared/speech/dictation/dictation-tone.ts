import { foldDictationText } from './dictation-text-folding'
import type { SystemDictationApp } from './system-dictation-types'

export const DICTATION_TONES = ['formal', 'casual', 'very-casual'] as const
export type DictationTone = (typeof DICTATION_TONES)[number]

/** `app` is any part of an app's name or its window title, so "Gmail" also finds a browser tab. */
export type DictationToneRule = { app: string; tone: DictationTone }

export const MAX_DICTATION_TONE_RULES = 50
export const MAX_DICTATION_TONE_APP_LENGTH = 60

export const DICTATION_TONE_INSTRUCTIONS: Record<DictationTone, string> = {
  formal:
    'Write it in a formal register, as for a professional email: full sentences, complete punctuation, no slang. Reword only where the register needs it.',
  casual:
    'Write it in a relaxed, friendly register, as in a chat with a colleague. Keep correct spelling and punctuation.',
  'very-casual':
    'Write it as a quick text to a friend: lowercase except for names, light punctuation, and no full stop at the end.'
}

export function isDictationTone(value: unknown): value is DictationTone {
  return DICTATION_TONES.some((tone) => tone === value)
}

export function dictationToneFor(
  rules: readonly DictationToneRule[] | undefined,
  app: SystemDictationApp | null
): DictationTone | undefined {
  if (!app) {
    return undefined
  }
  const where = foldDictationText(`${app.name}\n${app.title}`).folded
  return rules?.find((rule) => {
    const wanted = foldDictationText(rule.app.trim()).folded
    return wanted !== '' && where.includes(wanted)
  })?.tone
}
