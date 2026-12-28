import { foldDictationText } from './dictation-text-folding'

/** Saying `trigger` writes `text`. */
export type DictationSnippet = { trigger: string; text: string }

export const MAX_DICTATION_SNIPPETS = 200
export const MAX_DICTATION_SNIPPET_TRIGGER_LENGTH = 60
export const MAX_DICTATION_SNIPPET_TEXT_LENGTH = 2000

const escapePattern = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/**
 * Swaps each spoken trigger for its text, whatever its case or accents. A trigger that is the whole dictation
 * also loses the full stop the speech model adds, which would break an address or a link.
 */
export function expandDictationSnippets(
  text: string,
  snippets: readonly DictationSnippet[] | undefined
): string {
  const byTrigger = new Map<string, string>()
  for (const snippet of snippets ?? []) {
    const trigger = foldDictationText(snippet.trigger.trim()).folded.replace(/\s+/g, ' ')
    if (trigger) {
      byTrigger.set(trigger, snippet.text)
    }
  }
  if (byTrigger.size === 0) {
    return text
  }
  const whole = foldDictationText(text)
    .folded.trim()
    .replace(/^[¿¡]+|[.,;:!?…]+$/g, '')
    .replace(/\s+/g, ' ')
  const replacement = byTrigger.get(whole)
  if (replacement !== undefined) {
    return replacement
  }
  // Longest first, so "my work email" is not read as "my work".
  const triggers = [...byTrigger.keys()].sort((a, b) => b.length - a.length)
  const pattern = new RegExp(
    `(?<![\\p{L}\\p{N}])(?:${triggers.map((it) => escapePattern(it).replaceAll(' ', '\\s+')).join('|')})(?![\\p{L}\\p{N}])`,
    'gu'
  )
  const { folded, origin } = foldDictationText(text)
  let expanded = ''
  let from = 0
  for (const match of folded.matchAll(pattern)) {
    const end = match.index + match[0].length
    expanded += text.slice(from, origin[match.index]) + byTrigger.get(match[0].replace(/\s+/g, ' '))
    from = origin[end]
  }
  return expanded + text.slice(from)
}
