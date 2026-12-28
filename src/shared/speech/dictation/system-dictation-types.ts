/** Why the focused app did not take dictated text. */
export const SYSTEM_DICTATION_REFUSALS = [
  'focus-changed',
  'elevated',
  'permission',
  'unsupported',
  'failed'
] as const
export type SystemDictationRefusal = (typeof SYSTEM_DICTATION_REFUSALS)[number]

/** The app a dictation goes to; either part is empty where the platform hides it. */
export type SystemDictationApp = { name: string; title: string }

export type SystemDictationHistoryEntry = { id: string; at: number; text: string; app: string }

/** Null once typed. */
export type SystemDictationTypeResult = { refusal: SystemDictationRefusal | null }

/** 'shortcut-taken': another app or the desktop holds the chord, or it can't be a global one. */
export type SystemDictationShortcutStatus = 'off' | 'ready' | 'shortcut-taken' | 'no-shortcut'

/** How a dictation under way is going, from the Topo window that runs it. */
export type SystemDictationProgress = {
  phase: 'recording' | 'finishing'
  level: number
}

/** What the floating pill draws. */
export type SystemDictationOverlayState = {
  phase: 'idle' | SystemDictationProgress['phase']
  level: number
  notice: string | null
  labels: Record<SystemDictationPillAction, string>
}

/** What a Topo window running a dictation is asked to do. */
export type SystemDictationAction = 'finish' | 'cancel'
export type SystemDictationPillAction = 'start' | SystemDictationAction

/** What the pill's own menu asks a Topo window for. */
export type SystemDictationMenuRequest = 'open-settings' | 'toggle-pill-visibility'

/** What the pill window's preload exposes to its page. */
export type SystemDictationOverlayHost = {
  getState: () => Promise<SystemDictationOverlayState | null>
  onState: (listener: (state: SystemDictationOverlayState) => void) => () => void
  act: (action: SystemDictationPillAction) => Promise<void>
  /** Sizes the window to the pill. */
  fit: (size: { width: number; height: number }) => Promise<void>
  /** Moves the window so the grabbed point is under the pointer. */
  drag: (grabbed: { x: number; y: number }) => Promise<void>
  endDrag: () => Promise<void>
  openMenu: () => Promise<void>
}
