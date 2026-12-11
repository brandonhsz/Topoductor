import type RFB from '@novnc/novnc'

const XK_CONTROL_L = 0xffe3
const XK_SUPER_L = 0xffeb
const XK_SUPER_R = 0xffec

type ClipboardRfb = Pick<RFB, 'addEventListener' | 'clipboardPasteFrom' | 'sendKey'>

type ClipboardBridge = {
  readText: () => Promise<string>
  writeText: (text: string) => Promise<void>
}

/**
 * Bridges the local clipboard with the VNC server's: remote copies land locally, and the
 * local clipboard is pushed before a paste. On macOS Cmd+C/X/V become Ctrl+C/X/V remotely.
 */
export function attachRemoteDesktopClipboard(
  rfb: ClipboardRfb,
  screen: HTMLElement,
  signal: AbortSignal,
  bridge: ClipboardBridge = {
    readText: () => window.api.ui.readClipboardText(),
    writeText: (text) => window.api.ui.writeClipboardText(text)
  },
  isMac = navigator.userAgent.includes('Mac')
): void {
  let lastSynced: string | null = null
  const held = new Set<string>()

  const pushLocalClipboard = async (): Promise<void> => {
    const text = await bridge.readText().catch(() => '')
    if (signal.aborted || !text || text === lastSynced) {
      return
    }
    lastSynced = text
    rfb.clipboardPasteFrom(text)
  }

  rfb.addEventListener(
    'clipboard',
    (event) => {
      const text: unknown = event instanceof CustomEvent ? event.detail?.text : null
      if (typeof text === 'string' && text) {
        lastSynced = text
        void bridge.writeText(text).catch(() => {})
      }
    },
    { signal }
  )

  // Keeps right-click → Paste in remote apps on the latest local copy.
  screen.addEventListener('focusin', () => void pushLocalClipboard(), { signal })

  screen.addEventListener(
    'keyup',
    (event) => {
      held.delete(event.code)
      if (isClipboardChord(event, isMac)) {
        event.stopPropagation()
      }
    },
    { capture: true, signal }
  )
  screen.addEventListener(
    'keydown',
    (event) => {
      held.add(event.code)
      if (!isClipboardChord(event, isMac)) {
        return
      }
      // Capture on the parent runs before noVNC's canvas handler, so it never sees this key.
      event.preventDefault()
      event.stopPropagation()
      const keysym = event.code === 'KeyV' ? 0x76 : event.code === 'KeyC' ? 0x63 : 0x78
      const code = event.code
      void (async () => {
        if (code === 'KeyV') {
          await pushLocalClipboard()
        }
        if (signal.aborted) {
          return
        }
        if (isMac) {
          // noVNC already pressed Super for Cmd; release it so the remote sees Ctrl+key only.
          rfb.sendKey(XK_SUPER_L, 'MetaLeft', false)
          rfb.sendKey(XK_SUPER_R, 'MetaRight', false)
        }
        const ctrlHeld = !isMac && (held.has('ControlLeft') || held.has('ControlRight'))
        if (!ctrlHeld) {
          rfb.sendKey(XK_CONTROL_L, 'ControlLeft', true)
        }
        rfb.sendKey(keysym, code)
        if (!ctrlHeld) {
          rfb.sendKey(XK_CONTROL_L, 'ControlLeft', false)
        }
      })()
    },
    { capture: true, signal }
  )
  window.addEventListener('blur', () => held.clear(), { signal })
}

export function isClipboardChord(
  event: Pick<KeyboardEvent, 'code' | 'ctrlKey' | 'metaKey' | 'altKey'>,
  isMac: boolean
): boolean {
  if (event.altKey) {
    return false
  }
  if (isMac) {
    return (
      event.metaKey &&
      !event.ctrlKey &&
      (event.code === 'KeyV' || event.code === 'KeyC' || event.code === 'KeyX')
    )
  }
  return event.ctrlKey && !event.metaKey && event.code === 'KeyV'
}
