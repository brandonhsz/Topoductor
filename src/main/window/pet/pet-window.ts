import type { BaseWindow, Point, Size, WebContents, WebContentsView } from 'electron'
import {
  PET_WINDOW_BOB_PX,
  type PetWindowPresentation
} from '../../../shared/pets/pet-window-types'
import { createFloatingPanelWindow, loadFloatingPanelPage } from '../floating-panel-window'
import { FloatingPanelPlacement, type FloatingPanelAnchorStore } from '../floating-panel-placement'
import { defaultPetWindowAnchor } from './pet-window-placement'

const MAX_CRASHES = 3
const CRASH_WINDOW_MS = 60_000

export type PetWindowOptions = FloatingPanelAnchorStore & {
  /** The page keeps failing; the caller should put the pet back inside Topo. */
  onUnusable: () => void
}

type OpenPetWindow = {
  window: BaseWindow
  view: WebContentsView
  placement: FloatingPanelPlacement
}

/**
 * The pet's own always-on-top window. A BaseWindow, not a BrowserWindow: main treats every
 * BrowserWindow as an app window when it broadcasts, counts open windows or picks one to focus.
 */
export class PetWindow {
  private open: OpenPetWindow | null = null
  private presentation: PetWindowPresentation | null = null
  private crashedAt: number[] = []

  constructor(private readonly options: PetWindowOptions) {}

  get current(): PetWindowPresentation | null {
    return this.presentation
  }

  get baseWindow(): BaseWindow | null {
    return this.open?.window ?? null
  }

  owns(sender: WebContents): boolean {
    return this.open?.view.webContents === sender
  }

  show(presentation: PetWindowPresentation): void {
    this.presentation = presentation
    if (this.open) {
      this.open.view.webContents.send('petWindow:presentation', presentation)
    } else {
      this.create()
    }
  }

  close(): void {
    this.presentation = null
    this.crashedAt = []
    this.open?.window.destroy()
  }

  /** The window hugs the sprite, so nothing around the pet blocks clicks to what is behind it. */
  fitToSprite(sprite: Size): void {
    this.open?.placement.fit({ width: sprite.width, height: sprite.height + PET_WINDOW_BOB_PX })
  }

  drag(grabbed: Point): void {
    this.open?.placement.drag(grabbed)
  }

  endDrag(): void {
    this.open?.placement.endDrag()
  }

  private create(): void {
    const panel = createFloatingPanelWindow({
      title: 'Topo Pet',
      preload: 'pet-window-preload.js',
      partition: 'topo-pet-window'
    })
    const { window, view } = panel
    const contents = view.webContents
    const placement = new FloatingPanelPlacement(panel, this.options, defaultPetWindowAnchor)
    const open: OpenPetWindow = { window, view, placement }
    this.open = open

    contents.on('render-process-gone', () => this.recover(open))

    window.once('closed', () => {
      if (this.open === open) {
        this.open = null
      }
      // Unlike a BrowserWindow, a BaseWindow leaves its page running.
      if (!contents.isDestroyed()) {
        contents.close()
      }
    })

    loadFloatingPanelPage(contents, 'pet-window.html').catch((error: unknown) => {
      if (this.open === open) {
        console.warn('[pet-window] page failed to load', error)
        this.recover(open)
      }
    })
  }

  private recover(open: OpenPetWindow): void {
    if (this.open !== open) {
      return
    }
    open.window.destroy()
    const now = Date.now()
    this.crashedAt = [...this.crashedAt.filter((at) => now - at < CRASH_WINDOW_MS), now]
    if (this.crashedAt.length >= MAX_CRASHES) {
      this.close()
      this.options.onUnusable()
    } else if (this.presentation) {
      this.create()
    }
  }
}
