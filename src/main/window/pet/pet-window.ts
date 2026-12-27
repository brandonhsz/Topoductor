import {
  screen,
  type BaseWindow,
  type Point,
  type Rectangle,
  type Size,
  type WebContents,
  type WebContentsView
} from 'electron'
import {
  PET_WINDOW_BOB_PX,
  type PetWindowPresentation
} from '../../../shared/pets/pet-window-types'
import { isWindowlessLaunch } from '../activation/foreground-activation-policy'
import { createFloatingPanelWindow, loadFloatingPanelPage } from '../floating-panel-window'
import {
  defaultPetWindowAnchor,
  petWindowAnchorOf,
  petWindowBounds,
  type PetWindowAnchor
} from './pet-window-placement'

const MAX_CRASHES = 3
const CRASH_WINDOW_MS = 60_000

export type PetWindowOptions = {
  readAnchor: () => PetWindowAnchor | null
  saveAnchor: (anchor: PetWindowAnchor) => void
  /** The page keeps failing; the caller should put the pet back inside Topo. */
  onUnusable: () => void
}

type OpenPetWindow = {
  window: BaseWindow
  view: WebContentsView
  sprite: Size | null
  dragged: boolean
}

/**
 * The pet's own always-on-top window. A BaseWindow, not a BrowserWindow: main treats every
 * BrowserWindow as an app window when it broadcasts, counts open windows or picks one to focus.
 */
export class PetWindow {
  private open: OpenPetWindow | null = null
  private presentation: PetWindowPresentation | null = null
  private anchor: PetWindowAnchor | null = null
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
    if (!this.open) {
      return
    }
    this.open.sprite = sprite
    this.place()
    if (!isWindowlessLaunch() && !this.open.window.isVisible()) {
      this.open.window.showInactive()
    }
  }

  /** Keeps the grabbed point of the pet under the pointer; reading the pointer here avoids mixed-DPI drift. */
  drag(grabbed: Point): void {
    if (!this.open?.sprite) {
      return
    }
    this.open.dragged = true
    const pointer = screen.getCursorScreenPoint()
    this.anchor = petWindowAnchorOf({
      ...windowSize(this.open.sprite),
      x: pointer.x - grabbed.x,
      y: pointer.y - grabbed.y
    })
    this.place()
  }

  /** Also called after a plain click, which must not replace the anchor with its clamped position. */
  endDrag(): void {
    if (this.open?.sprite && this.open.dragged && this.anchor) {
      this.open.dragged = false
      const { x, y } = this.open.window.getBounds()
      this.anchor = petWindowAnchorOf({ ...windowSize(this.open.sprite), x, y })
      this.options.saveAnchor(this.anchor)
    }
  }

  private readonly place = (): void => {
    if (!this.open?.sprite) {
      return
    }
    const { window, view, sprite } = this.open
    const size = windowSize(sprite)
    this.anchor ??=
      this.options.readAnchor() ?? defaultPetWindowAnchor(screen.getPrimaryDisplay(), size)
    const next = petWindowBounds(this.anchor, size, screen.getAllDisplays())
    if (!sameBounds(window.getBounds(), next)) {
      // Always the full rectangle: moving alone lets Windows resize the window between display scales.
      window.setBounds(next)
    }
    const content = { x: 0, y: 0, ...size }
    if (!sameBounds(view.getBounds(), content)) {
      view.setBounds(content)
    }
  }

  private create(): void {
    const { window, view } = createFloatingPanelWindow({
      title: 'Topo Pet',
      preload: 'pet-window-preload.js',
      partition: 'topo-pet-window'
    })
    const contents = view.webContents
    const open: OpenPetWindow = { window, view, sprite: null, dragged: false }
    this.open = open

    contents.on('render-process-gone', () => this.recover(open))

    screen.on('display-added', this.place)
    screen.on('display-removed', this.place)
    screen.on('display-metrics-changed', this.place)
    window.once('closed', () => {
      screen.off('display-added', this.place)
      screen.off('display-removed', this.place)
      screen.off('display-metrics-changed', this.place)
      if (this.open === open) {
        this.open = null
        this.anchor = null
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

function windowSize(sprite: Size): Size {
  return { width: sprite.width, height: sprite.height + PET_WINDOW_BOB_PX }
}

function sameBounds(a: Rectangle, b: Rectangle): boolean {
  return a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height
}
