import type { BaseWindow, Point, Size, WebContents, WebContentsView } from 'electron'
import type { SystemDictationOverlayState } from '../../../shared/speech/dictation/system-dictation-types'
import { FloatingPanelPlacement, type FloatingPanelAnchorStore } from '../floating-panel-placement'
import { createFloatingPanelWindow, loadFloatingPanelPage } from '../floating-panel-window'

type OpenOverlay = { window: BaseWindow; view: WebContentsView; placement: FloatingPanelPlacement }

/** The system-wide dictation pill. It stays on screen, wherever the user dragged it, until closed. */
export class DictationOverlayWindow {
  private open: OpenOverlay | null = null
  private shown: SystemDictationOverlayState | null = null

  constructor(private readonly anchorStore: FloatingPanelAnchorStore) {}

  get state(): SystemDictationOverlayState | null {
    return this.shown
  }

  get baseWindow(): BaseWindow | null {
    return this.open?.window ?? null
  }

  owns(sender: WebContents): boolean {
    return this.open?.view.webContents === sender
  }

  /** A pill that isn't `visible` keeps its page loaded, so it can appear the moment dictation starts. */
  show(state: SystemDictationOverlayState, visible: boolean): void {
    this.shown = state
    if (this.open) {
      this.open.view.webContents.send('dictationOverlay:state', state)
    } else {
      this.create()
    }
    this.open?.placement.setVisible(visible)
  }

  close(): void {
    this.shown = null
    this.open?.window.destroy()
  }

  fit(size: Size): void {
    this.open?.placement.fit(size)
  }

  drag(grabbed: Point): void {
    this.open?.placement.drag(grabbed)
  }

  endDrag(): void {
    this.open?.placement.endDrag()
  }

  private create(): void {
    const panel = createFloatingPanelWindow({
      title: 'Topo Dictation',
      preload: 'dictation-overlay-preload.js',
      partition: 'topo-dictation-overlay'
    })
    const { window, view } = panel
    const placement = new FloatingPanelPlacement(panel, this.anchorStore, ({ workArea }) => ({
      x: workArea.x + Math.floor(workArea.width / 2),
      y: workArea.y + workArea.height
    }))
    const open: OpenOverlay = { window, view, placement }
    this.open = open
    const contents = view.webContents
    window.once('closed', () => {
      if (this.open === open) {
        this.open = null
      }
      // Unlike a BrowserWindow, a BaseWindow leaves its page running.
      if (!contents.isDestroyed()) {
        contents.close()
      }
    })
    // Dictation works without its pill; the next change opens a new one.
    contents.on('render-process-gone', () => window.destroy())
    loadFloatingPanelPage(contents, 'dictation-overlay.html').catch((error: unknown) => {
      if (this.open === open) {
        console.warn('[dictation-overlay] page failed to load', error)
        window.destroy()
      }
    })
  }
}
