import { screen, type BaseWindow, type WebContents, type WebContentsView } from 'electron'
import type { SystemDictationOverlayState } from '../../../shared/speech/dictation/system-dictation-types'
import { isWindowlessLaunch } from '../activation/foreground-activation-policy'
import { createFloatingPanelWindow, loadFloatingPanelPage } from '../floating-panel-window'

const SIZE = { width: 464, height: 64 }
const BOTTOM_MARGIN = 24

/** The system-wide dictation pill, at the bottom of the display the pointer is on. */
export class DictationOverlayWindow {
  private open: { window: BaseWindow; view: WebContentsView } | null = null
  private shown: SystemDictationOverlayState = { presentation: null, notice: null }

  get state(): SystemDictationOverlayState {
    return this.shown
  }

  owns(sender: WebContents): boolean {
    return this.open?.view.webContents === sender
  }

  update(state: SystemDictationOverlayState): void {
    this.shown = state
    if (!state.presentation && !state.notice) {
      this.close()
    } else if (this.open) {
      this.open.view.webContents.send('dictationOverlay:state', state)
    } else {
      this.create()
    }
  }

  close(): void {
    this.open?.window.destroy()
  }

  private create(): void {
    const panel = createFloatingPanelWindow({
      title: 'Topo Dictation',
      preload: 'dictation-overlay-preload.js',
      partition: 'topo-dictation-overlay'
    })
    const { window, view } = panel
    this.open = panel
    const { workArea } = screen.getDisplayNearestPoint(screen.getCursorScreenPoint())
    window.setBounds({
      ...SIZE,
      x: Math.round(workArea.x + (workArea.width - SIZE.width) / 2),
      y: workArea.y + workArea.height - SIZE.height - BOTTOM_MARGIN
    })
    view.setBounds({ x: 0, y: 0, ...SIZE })
    const contents = view.webContents
    window.once('closed', () => {
      if (this.open === panel) {
        this.open = null
      }
      // Unlike a BrowserWindow, a BaseWindow leaves its page running.
      if (!contents.isDestroyed()) {
        contents.close()
      }
    })
    // Dictation works without its pill; the next update opens a new one.
    contents.on('render-process-gone', () => window.destroy())
    loadFloatingPanelPage(contents, 'dictation-overlay.html').then(
      () => {
        if (this.open === panel && !isWindowlessLaunch()) {
          window.showInactive()
        }
      },
      (error: unknown) => {
        if (this.open === panel) {
          console.warn('[dictation-overlay] page failed to load', error)
          window.destroy()
        }
      }
    )
  }
}
