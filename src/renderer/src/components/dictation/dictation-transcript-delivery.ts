import { toast } from 'sonner'
import { translate } from '@/i18n/i18n'
import { describeClipboardWriteFailure } from '@/lib/clipboard/clipboard-write-failure'
import { appendDictationText } from '../../../../shared/speech/dictation/dictation-transcript-spacing'
import { dictationLiveAddition } from '../../../../shared/speech/dictation/dictation-live-addition'
import { insertText, type DictationInsertionTarget } from './dictation-insertion-target'
import { showSystemDictationNotice } from './system-wide/system-dictation-notice'

// Longer than a streaming model's decode step, so a word is not typed half spelled while speech goes on.
const LAST_WORD_SETTLE_MS = 1500

export type DictationTranscriptDelivery = ((
  text: string,
  target: DictationInsertionTarget | null
) => void) & {
  /** A phrase's words before its final, typed as they settle where the target can't show tentative text. */
  preview: (text: string, target: DictationInsertionTarget | null) => void
  /** Drops a preview's unsettled last word. */
  endPreview: () => void
  /** Everything this session has typed into its target so far. */
  landedText: () => string
  /** Waits for every final so far to land; false if any went to the clipboard instead. */
  settled: () => Promise<boolean>
  /** What AI cleanup is holding back, or null when nothing is held. */
  held: () => string | null
  /** Stops holding: `text` (the cleaned words), else the held words as heard, lands once where they were going. */
  releaseHeld: (text?: string, fallback?: DictationInsertionTarget | null) => void
  /** Holds the finals that follow, as a retry of a failed session does while cleanup is on. */
  hold: () => void
}

/** One session's finals, inserted in order; text that can't land goes to the clipboard so it isn't lost. With `hold`, finals wait for AI cleanup and land together. */
export function createDictationTranscriptDelivery(hold = false): DictationTranscriptDelivery {
  let lastLanded = ''
  let allLanded = ''
  let missed = ''
  let queue = Promise.resolve()
  let holding = hold
  let held = ''
  let heldTarget: DictationInsertionTarget | null = null
  let previewed = ''
  let settleTimer: ReturnType<typeof setTimeout> | undefined
  /** `continues`: text that carries on from the last insert, with its own spacing. */
  const insert = (
    text: string,
    target: DictationInsertionTarget | null,
    continues = false
  ): void => {
    const append = (before: string): string =>
      continues ? before + text : appendDictationText(before, text)
    queue = queue.then(async () => {
      const landed =
        target && !(target.kind === 'system' && missed)
          ? await insertText(text, target, continues ? '' : lastLanded).catch(() => false)
          : false
      if (landed) {
        lastLanded = text
        allLanded = append(allLanded)
        return
      }
      missed = append(missed).trimStart()
      await copyMissedDictation(missed, target)
    })
  }
  const insertLive = (
    text: string,
    target: DictationInsertionTarget | null,
    settled: boolean
  ): void => {
    const { addition, typed } = dictationLiveAddition(previewed, text, settled)
    const continues = previewed !== ''
    previewed = typed
    if (addition) {
      insert(addition, target, continues)
    }
  }
  const endPreview = (): void => clearTimeout(settleTimer)
  const deliver = (text: string, target: DictationInsertionTarget | null): void => {
    // A shortcut can start before the editor gets focus. Keep those words together until finish.
    if (!holding && target && !held) {
      if (target.kind === 'system') {
        endPreview()
        insertLive(text, target, true)
        previewed = ''
        return
      }
      insert(text, target)
      return
    }
    held = appendDictationText(held, text)
    heldTarget = target
  }
  return Object.assign(deliver, {
    preview: (text: string, target: DictationInsertionTarget | null): void => {
      if (holding || target?.kind !== 'system' || !text.trim()) {
        return
      }
      endPreview()
      insertLive(text, target, false)
      settleTimer = setTimeout(() => insertLive(text, target, true), LAST_WORD_SETTLE_MS)
    },
    endPreview,
    landedText: () => allLanded,
    settled: () => queue.then(() => missed === ''),
    held: () => (holding && held ? held : null),
    hold: (): void => {
      holding = true
      held = ''
    },
    releaseHeld: (text = held, fallback: DictationInsertionTarget | null = null): void => {
      if (!holding && !held) {
        return
      }
      held = ''
      holding = false
      if (text) {
        insert(text, heldTarget ?? fallback)
      }
    }
  })
}

async function copyMissedDictation(
  text: string,
  target: DictationInsertionTarget | null
): Promise<void> {
  // One toast per session's missed text, updated as more arrives.
  const id = 'dictation-missed-text'
  try {
    await window.api.ui.writeClipboardText(text)
  } catch (error) {
    toast.error(
      translate(
        'auto.components.dictation.dictation-transcript-delivery.lost',
        "Dictation couldn't be inserted or copied."
      ),
      { id, description: describeClipboardWriteFailure(error) }
    )
    return
  }
  if (target?.kind === 'system') {
    showSystemDictationNotice(
      translate(
        'components.dictation.systemWide.copied',
        'Copied to the clipboard. Paste it where you want it.'
      )
    )
    return
  }
  toast.message(
    target
      ? translate(
          'auto.components.dictation.dictation-transcript-delivery.copiedAfterFailedInsert',
          "Dictation couldn't be inserted, so it was copied to the clipboard."
        )
      : translate(
          'auto.components.dictation.dictation-transcript-delivery.copiedWithoutTarget',
          'No text field was focused, so dictation was copied to the clipboard.'
        ),
    { id }
  )
}
