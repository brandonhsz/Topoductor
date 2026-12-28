import { setTimeout as delay } from 'node:timers/promises'
import { globalShortcut, Notification, type WebContents } from 'electron'
import { isLinuxWaylandSession } from '../../../shared/app-lifecycle/launch/linux-wayland-session'
import type {
  SystemDictationApp,
  SystemDictationOverlayState,
  SystemDictationPillAction,
  SystemDictationProgress,
  SystemDictationTypeResult
} from '../../../shared/speech/dictation/system-dictation-types'
import type { DictationShortcutMode } from '../../../shared/speech/dictation/dictation-shortcut-mode'
import { translateMain } from '../../i18n/main-i18n'
import { mainWindowWebContents } from '../../window/app-window-registry'
import { sendToSenderWindow } from '../../window/app-window-routing'
import { DictationOverlayWindow } from '../../window/dictation-overlay/dictation-overlay-window'
import type { FloatingPanelAnchorStore } from '../../window/floating-panel-placement'
import { popUpDictationPillMenu } from './dictation-pill-menu'
import { openFocusedAppTypist, type FocusedAppTypist } from './focused-app-typist'
import { readPortalConsentToken, savePortalConsentToken } from './portal-consent-token'

const NOTICE_MS = 5_000
// Covers a Topo window that never answers the start, such as one still loading.
const START_ANSWER_MS = 15_000
// Held this long, the shortcut is push-to-talk: letting go finishes. A shorter press leaves it recording.
const PUSH_TO_TALK_MS = 500
const SHORTCUT_POLL_MS = 40

export type SystemDictationOptions = FloatingPanelAnchorStore & {
  shortcutMode: () => DictationShortcutMode
  pillOnlyWhileDictating: () => boolean
  /** Told every text written, even one the app then refused. */
  remember: (text: string, app: string) => void
}

type Session = {
  topo: WebContents
  typist: FocusedAppTypist
  app: SystemDictationApp | null
  unanswered: NodeJS.Timeout | null
  release: () => void
}

/**
 * Dictation into whichever app has focus. The main Topo window records and transcribes as it does for its own
 * panes, even while hidden in the tray; main owns the shortcut, the focused app and the floating pill.
 */
export class SystemDictation {
  private session: Session | null = null
  private opening = false
  private enabled = false
  private shortcutDown = false
  private progress: SystemDictationProgress | null = null
  private notice: { text: string; timer: NodeJS.Timeout } | null = null
  private escapeHeld = false
  // In memory only, for the pill's menu.
  private lastText = ''
  // The pill lives as long as any Topo window does, so it never keeps a closed Topo running.
  private readonly topoWindows = new Set<WebContents>()
  readonly overlay: DictationOverlayWindow

  constructor(private readonly options: SystemDictationOptions) {
    this.overlay = new DictationOverlayWindow(options)
  }

  setEnabled(enabled: boolean): void {
    this.enabled = enabled
    if (enabled) {
      this.draw()
    } else {
      this.end()
      this.clearNotice()
      this.draw()
    }
  }

  attach(topo: WebContents): void {
    if (!this.topoWindows.has(topo)) {
      this.topoWindows.add(topo)
      const detach = (): void => {
        this.topoWindows.delete(topo)
        this.draw()
      }
      topo.once('destroyed', detach)
      topo.once('render-process-gone', detach)
    }
    this.draw()
  }

  /** A global shortcut, which follows the dictation mode chosen in Settings. The keyboard's is asked of the typist. */
  async press(isHeld?: () => boolean): Promise<void> {
    // A held chord can repeat.
    if (this.shortcutDown) {
      return
    }
    if (this.session) {
      this.act('finish')
      return
    }
    const pressedAt = Date.now()
    const session = await this.start()
    if (session) {
      await this.finishOnRelease(session, pressedAt, isHeld ?? session.typist.shortcutHeld)
    }
  }

  act(action: SystemDictationPillAction): void {
    if (action === 'start') {
      this.start().catch((error: unknown) =>
        console.warn('[system-dictation] could not start', error)
      )
    } else if (this.session) {
      sendToSenderWindow(this.session.topo, 'systemDictation:action', action)
    }
  }

  async type(sender: WebContents, text: string): Promise<SystemDictationTypeResult> {
    if (this.session?.topo !== sender) {
      return { refusal: 'failed' }
    }
    this.lastText = text.trim()
    this.options.remember(this.lastText, this.session.app?.name ?? '')
    return { refusal: await this.session.typist.type(text) }
  }

  /** Null ends the dictation. */
  present(sender: WebContents, progress: SystemDictationProgress | null): void {
    if (this.session?.topo !== sender) {
      return
    }
    if (this.session.unanswered) {
      clearTimeout(this.session.unanswered)
      this.session.unanswered = null
      if (progress && !canFloat()) {
        notify(translateMain('native.dictation.listening', 'Listening…'))
      }
    }
    if (!progress) {
      this.end()
      return
    }
    this.progress = progress
    this.holdEscape(progress.phase === 'recording')
    this.draw()
  }

  showNotice(text: string): void {
    if (!canFloat()) {
      notify(text)
      return
    }
    this.clearNotice()
    const timer = setTimeout(() => {
      this.notice = null
      this.draw()
    }, NOTICE_MS)
    this.notice = { text, timer }
    this.draw()
  }

  openMenu(): void {
    if (this.overlay.baseWindow) {
      popUpDictationPillMenu(this.overlay.baseWindow, {
        lastText: this.lastText,
        onlyWhileDictating: this.options.pillOnlyWhileDictating()
      })
    }
  }

  /** Redraws the pill, reopening it if a quit that was then canceled closed it. */
  draw(): void {
    if (!this.enabled || this.topoWindows.size === 0 || !canFloat()) {
      this.overlay.close()
      return
    }
    const phase = this.progress?.phase ?? 'idle'
    const visible =
      phase !== 'idle' || this.notice !== null || !this.options.pillOnlyWhileDictating()
    const state: SystemDictationOverlayState = {
      phase,
      level: this.progress?.level ?? 0,
      notice: this.notice?.text ?? null,
      labels: {
        start: translateMain('native.dictation.start', 'Dictate'),
        finish: translateMain('native.dictation.finish', 'Finish'),
        cancel: translateMain('native.dictation.cancel', 'Cancel')
      }
    }
    this.overlay.show(state, visible)
  }

  private async start(): Promise<Session | null> {
    const topo = mainWindowWebContents()
    if (this.session || this.opening || !topo || topo.isDestroyed()) {
      return null
    }
    this.opening = true
    this.clearNotice()
    // Shown before anything is ready, so the press visibly took.
    this.progress = { phase: 'recording', level: 0 }
    this.draw()
    try {
      const savedToken = await readPortalConsentToken()
      const opened = await openFocusedAppTypist(savedToken)
      if ('refusal' in opened) {
        sendToSenderWindow(topo, 'systemDictation:refused', opened.refusal)
        return null
      }
      if (opened.restoreToken && opened.restoreToken !== savedToken) {
        void savePortalConsentToken(opened.restoreToken)
      }
      if (!this.enabled || topo.isDestroyed()) {
        opened.typist.close()
        return null
      }
      return this.begin(topo, opened.typist, opened.app)
    } finally {
      this.opening = false
      if (!this.session) {
        this.progress = null
        this.draw()
      }
    }
  }

  private async finishOnRelease(
    session: Session,
    pressedAt: number,
    isHeld: () => boolean | Promise<boolean | null>
  ): Promise<void> {
    let held: boolean | null = null
    let sawItDown = false
    this.shortcutDown = true
    try {
      while (this.session === session && (held = await isHeld())) {
        sawItDown = true
        await delay(SHORTCUT_POLL_MS)
      }
    } finally {
      this.shortcutDown = false
    }
    // Where the platform hides the release, every mode is tap to start and tap to finish.
    const mode = held === null ? 'toggle' : this.options.shortcutMode()
    if (this.session !== session || mode === 'toggle') {
      return
    }
    const wasHeld = sawItDown && Date.now() - pressedAt >= PUSH_TO_TALK_MS
    if (wasHeld) {
      this.act('finish')
    } else if (mode === 'hold') {
      // Too short to have said anything.
      this.act('cancel')
    }
  }

  private begin(
    topo: WebContents,
    typist: FocusedAppTypist,
    app: SystemDictationApp | null
  ): Session {
    const end = (): void => this.end()
    topo.once('destroyed', end)
    topo.once('render-process-gone', end)
    topo.once('did-navigate', end)
    const session: Session = {
      topo,
      typist,
      app,
      unanswered: setTimeout(end, START_ANSWER_MS),
      release: () => {
        if (!topo.isDestroyed()) {
          topo.off('destroyed', end)
          topo.off('render-process-gone', end)
          topo.off('did-navigate', end)
        }
      }
    }
    this.session = session
    sendToSenderWindow(topo, 'systemDictation:start', app)
    return session
  }

  private end(): void {
    const { session } = this
    this.session = null
    this.progress = null
    this.holdEscape(false)
    if (session) {
      if (session.unanswered) {
        clearTimeout(session.unanswered)
      }
      session.release()
      session.typist.close()
    }
    this.draw()
  }

  private clearNotice(): void {
    if (this.notice) {
      clearTimeout(this.notice.timer)
      this.notice = null
    }
  }

  /** Esc cancels from any app, but is taken from them only while recording. */
  private holdEscape(hold: boolean): void {
    if (hold === this.escapeHeld) {
      return
    }
    if (hold) {
      this.escapeHeld = globalShortcut.register('Escape', () => this.act('cancel'))
    } else {
      globalShortcut.unregister('Escape')
      this.escapeHeld = false
    }
  }
}

/** Wayland lets no app place its own window or keep it on top, so a notification stands in for the pill. */
function canFloat(): boolean {
  return !isLinuxWaylandSession({ platform: process.platform, env: process.env })
}

function notify(body: string): void {
  if (Notification.isSupported()) {
    new Notification({ title: 'Topo', body, silent: true }).show()
  }
}
