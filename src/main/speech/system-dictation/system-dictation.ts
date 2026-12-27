import { globalShortcut, Notification, type WebContents } from 'electron'
import { isLinuxWaylandSession } from '../../../shared/app-lifecycle/launch/linux-wayland-session'
import type {
  SystemDictationAction,
  SystemDictationNotice,
  SystemDictationPresentation,
  SystemDictationTypeResult
} from '../../../shared/speech/dictation/system-dictation-types'
import { mainWindowWebContents } from '../../window/app-window-registry'
import { sendToSenderWindow } from '../../window/app-window-routing'
import { DictationOverlayWindow } from '../../window/dictation-overlay/dictation-overlay-window'
import { openFocusedAppTypist, type FocusedAppTypist } from './focused-app-typist'
import { readPortalConsentToken, savePortalConsentToken } from './portal-consent-token'

const NOTICE_MS = 5_000
// Covers a Topo window that never answers the start, such as one still loading.
const START_ANSWER_MS = 15_000

type Session = {
  topo: WebContents
  typist: FocusedAppTypist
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
  private presentation: SystemDictationPresentation | null = null
  private notice: { value: SystemDictationNotice; timer: NodeJS.Timeout } | null = null
  private escapeHeld = false
  readonly overlay = new DictationOverlayWindow()

  /** The global shortcut: starts, or finishes what it started. */
  async press(): Promise<void> {
    if (this.session) {
      this.act('finish')
      return
    }
    const topo = mainWindowWebContents()
    if (this.opening || !topo || topo.isDestroyed()) {
      return
    }
    this.opening = true
    try {
      const savedToken = await readPortalConsentToken()
      const opened = await openFocusedAppTypist(savedToken)
      if ('refusal' in opened) {
        sendToSenderWindow(topo, 'systemDictation:refused', opened.refusal)
        return
      }
      if (opened.restoreToken && opened.restoreToken !== savedToken) {
        void savePortalConsentToken(opened.restoreToken)
      }
      this.begin(topo, opened.typist)
    } finally {
      this.opening = false
    }
  }

  act(action: SystemDictationAction): void {
    if (this.session) {
      sendToSenderWindow(this.session.topo, 'systemDictation:action', action)
    }
  }

  async type(sender: WebContents, text: string): Promise<SystemDictationTypeResult> {
    if (this.session?.topo !== sender) {
      return { refusal: 'failed' }
    }
    return { refusal: await this.session.typist.type(text) }
  }

  /** Null ends the dictation. */
  present(sender: WebContents, presentation: SystemDictationPresentation | null): void {
    if (this.session?.topo !== sender) {
      return
    }
    if (this.session.unanswered) {
      clearTimeout(this.session.unanswered)
      this.session.unanswered = null
      if (presentation && !canFloat()) {
        notify(presentation.status)
      }
    }
    if (!presentation) {
      this.end()
      return
    }
    this.presentation = presentation
    this.holdEscape(presentation.phase === 'recording')
    this.draw()
  }

  showNotice(value: SystemDictationNotice): void {
    if (!canFloat()) {
      notify(value.text)
      return
    }
    this.clearNotice()
    const timer = setTimeout(() => {
      this.notice = null
      this.draw()
    }, NOTICE_MS)
    this.notice = { value, timer }
    this.draw()
  }

  dispose(): void {
    this.end()
    this.clearNotice()
    this.overlay.close()
  }

  private begin(topo: WebContents, typist: FocusedAppTypist): void {
    const end = (): void => this.end()
    topo.once('destroyed', end)
    topo.once('render-process-gone', end)
    topo.once('did-navigate', end)
    this.session = {
      topo,
      typist,
      unanswered: setTimeout(end, START_ANSWER_MS),
      release: () => {
        if (!topo.isDestroyed()) {
          topo.off('destroyed', end)
          topo.off('render-process-gone', end)
          topo.off('did-navigate', end)
        }
      }
    }
    sendToSenderWindow(topo, 'systemDictation:start')
  }

  private end(): void {
    const { session } = this
    this.session = null
    this.presentation = null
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

  private draw(): void {
    if (canFloat()) {
      this.overlay.update({
        presentation: this.presentation,
        notice: this.notice?.value ?? null
      })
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
