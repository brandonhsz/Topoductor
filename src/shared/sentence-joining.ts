// Japanese and Chinese run on after a full-width terminator; any other sentence takes a space.
const RUNS_ON_AFTER = /[\u3002\uFF01\uFF1F]$/

/** Use each preceding sentence’s language, not UI locale, so English fallback text keeps its space beside translations. */
export function joinSentences(sentences: readonly string[]): string {
  return sentences
    .map((sentence, index) =>
      index === 0 || RUNS_ON_AFTER.test(sentences[index - 1]) ? sentence : ` ${sentence}`
    )
    .join('')
}

// Why: a CJK sentence whose catalog value drops its final stop still ends there, so it gets 。, not a space.
/** What goes after a sentence when the next one is markup (a link), not a string joinSentences can join. */
export function sentenceSeparatorAfter(previous: string): string {
  const text = withoutTrailingClosers(previous)
  if (RUNS_ON_AFTER.test(text)) {
    return ''
  }
  // Why: a closer hides the stop only when CJK text ends inside it, so "…（/Users/张三/repo）" keeps its space.
  const ending = text === previous ? previous : text.slice(-1)
  return CJK_TEXT.test(ending) && !ENDS_IN_PUNCTUATION.test(text) ? '。' : ' '
}

const CJK_TEXT = /[\u3040-\u30FF\u3400-\u9FFF\uF900-\uFAFF]/u

const ENDS_IN_PUNCTUATION = /[\p{P}\p{S}]$/u

// Why: a loop, not /[…]+$/, which backtracks quadratically on a long closer run that isn't at the end.
function withoutTrailingClosers(text: string): string {
  let end = text.length
  while (end > 0 && CLOSERS.has(text[end - 1])) {
    end--
  }
  return text.slice(0, end)
}

// Why: CJK closers and curly quotes only; ASCII ' " ) ] keep their space so an ASCII-quoted CJK value in English text isn't stopped.
const CLOSERS = new Set('”’」』）】》〉')
