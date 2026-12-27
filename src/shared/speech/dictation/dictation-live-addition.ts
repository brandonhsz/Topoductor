export type DictationLiveAddition = {
  /** What to type now, after what was typed before. */
  addition: string
  /** The words accounted for so far, to pass back as `typed`. */
  typed: string
}

const wordsOf = (text: string): string[] => text.split(/\s+/).filter(Boolean)

/**
 * What a phrase's growing text adds to the words already typed for it, for apps where typed text can't be
 * taken back. Unless `settled`, the last word waits, as the model may still be spelling it. A revision of words
 * already typed is left alone; only the words after them are added.
 */
export function dictationLiveAddition(
  typed: string,
  text: string,
  settled: boolean
): DictationLiveAddition {
  const whole = text.trim()
  const next = settled ? whole : whole.slice(0, Math.max(0, whole.search(/\s\S*$/))).trimEnd()
  if (next.startsWith(typed)) {
    return { addition: next.slice(typed.length), typed: next }
  }
  const typedCount = wordsOf(typed).length
  const added = wordsOf(next).slice(typedCount)
  return added.length === 0
    ? { addition: '', typed }
    : { addition: ` ${added.join(' ')}`, typed: next }
}
