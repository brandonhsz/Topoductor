import {
  screen,
  type BaseWindow,
  type Display,
  type Point,
  type Rectangle,
  type Size,
  type WebContentsView
} from 'electron'
import { isWindowlessLaunch } from './activation/foreground-activation-policy'
import { petWindowAnchorOf, petWindowBounds } from './pet/pet-window-placement'

export type FloatingPanelAnchorStore = {
  readAnchor: () => Point | null
  saveAnchor: (anchor: Point) => void
}

/** Keeps a floating panel hugging its content where the user dragged it, on a display that still exists. */
export class FloatingPanelPlacement {
  private anchor: Point | null = null
  private size: Size | null = null
  private visible = true
  private dragged = false

  constructor(
    private readonly panel: { window: BaseWindow; view: WebContentsView },
    private readonly store: FloatingPanelAnchorStore,
    private readonly defaultAnchor: (primary: Display, size: Size) => Point
  ) {
    screen.on('display-added', this.place)
    screen.on('display-removed', this.place)
    screen.on('display-metrics-changed', this.place)
    panel.window.once('closed', () => {
      screen.off('display-added', this.place)
      screen.off('display-removed', this.place)
      screen.off('display-metrics-changed', this.place)
      this.size = null
    })
  }

  /** Nothing around the content blocks clicks to what is behind it. A panel stays hidden until its first fit. */
  fit(size: Size): void {
    this.size = size
    this.place()
    this.reveal()
  }

  setVisible(visible: boolean): void {
    this.visible = visible
    if (visible) {
      this.reveal()
    } else {
      this.panel.window.hide()
    }
  }

  /** Keeps the grabbed point under the pointer; reading the pointer here avoids mixed-DPI drift. */
  drag(grabbed: Point): void {
    if (!this.size) {
      return
    }
    this.dragged = true
    const pointer = screen.getCursorScreenPoint()
    this.anchor = petWindowAnchorOf({
      ...this.size,
      x: pointer.x - grabbed.x,
      y: pointer.y - grabbed.y
    })
    this.place()
  }

  /** Also called after a plain click, which must not replace the anchor with its clamped position. */
  endDrag(): void {
    if (this.size && this.dragged && this.anchor) {
      this.dragged = false
      const { x, y } = this.panel.window.getBounds()
      this.anchor = petWindowAnchorOf({ ...this.size, x, y })
      this.store.saveAnchor(this.anchor)
    }
  }

  private reveal(): void {
    const { window } = this.panel
    if (this.size && this.visible && !isWindowlessLaunch() && !window.isVisible()) {
      window.showInactive()
    }
  }

  private readonly place = (): void => {
    if (!this.size) {
      return
    }
    const { window, view } = this.panel
    this.anchor ??=
      this.store.readAnchor() ?? this.defaultAnchor(screen.getPrimaryDisplay(), this.size)
    const next = petWindowBounds(this.anchor, this.size, screen.getAllDisplays())
    if (!sameBounds(window.getBounds(), next)) {
      // Always the full rectangle: moving alone lets Windows resize the window between display scales.
      window.setBounds(next)
    }
    const content = { x: 0, y: 0, ...this.size }
    if (!sameBounds(view.getBounds(), content)) {
      view.setBounds(content)
    }
  }
}

function sameBounds(a: Rectangle, b: Rectangle): boolean {
  return a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height
}
