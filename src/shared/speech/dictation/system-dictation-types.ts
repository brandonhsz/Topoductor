/** Why the focused app did not take dictated text. */
export const SYSTEM_DICTATION_REFUSALS = [
  'focus-changed',
  'elevated',
  'permission',
  'unsupported',
  'failed'
] as const
export type SystemDictationRefusal = (typeof SYSTEM_DICTATION_REFUSALS)[number]

/** Null once typed. */
export type SystemDictationTypeResult = { refusal: SystemDictationRefusal | null }

/** 'shortcut-taken': another app or the desktop holds the chord, or it can't be a global one. */
export type SystemDictationShortcutStatus = 'off' | 'ready' | 'shortcut-taken' | 'no-shortcut'

export type SystemDictationPhase = 'recording' | 'finishing'

/** What the floating pill draws. The Topo window that runs the dictation sends it, already translated. */
export type SystemDictationPresentation = {
  phase: SystemDictationPhase
  words: string
  status: string
  level: number
  dark: boolean
  finishLabel: string
  cancelLabel: string
}

export type SystemDictationNotice = { text: string; dark: boolean }

export type SystemDictationOverlayState = {
  presentation: SystemDictationPresentation | null
  notice: SystemDictationNotice | null
}

export type SystemDictationAction = 'finish' | 'cancel'

/** What the pill window's preload exposes to its page. */
export type SystemDictationOverlayHost = {
  getState: () => Promise<SystemDictationOverlayState>
  onState: (listener: (state: SystemDictationOverlayState) => void) => () => void
  act: (action: SystemDictationAction) => Promise<void>
}
