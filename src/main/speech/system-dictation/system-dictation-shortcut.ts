import { globalShortcut } from 'electron'
import { parseKeybinding } from '../../../shared/keybindings/parser'
import type { SystemDictationShortcutStatus } from '../../../shared/speech/dictation/system-dictation-types'
import { toElectronAccelerator } from '../../keybindings/electron-accelerator'

/** The one chord that starts dictation while another app has focus. */
export class SystemDictationShortcut {
  private registered: string | null = null
  private current: SystemDictationShortcutStatus = 'off'

  constructor(private readonly onPress: () => void) {}

  get status(): SystemDictationShortcutStatus {
    return this.current
  }

  sync(enabled: boolean, bindings: readonly string[]): SystemDictationShortcutStatus {
    const accelerator = enabled ? firstGlobalAccelerator(bindings) : null
    if (accelerator !== null && accelerator === this.registered) {
      return this.current
    }
    this.release()
    if (!enabled) {
      this.current = 'off'
    } else if (accelerator === null) {
      this.current = 'no-shortcut'
    } else if (tryRegister(accelerator, this.onPress)) {
      this.registered = accelerator
      this.current = 'ready'
    } else {
      this.current = 'shortcut-taken'
    }
    return this.current
  }

  release(): void {
    if (this.registered !== null) {
      globalShortcut.unregister(this.registered)
      this.registered = null
    }
    this.current = 'off'
  }
}

/** A chord without a modifier would take a plain key away from every app. */
function firstGlobalAccelerator(bindings: readonly string[]): string | null {
  for (const binding of bindings) {
    const parsed = parseKeybinding(binding)
    if (!parsed || !(parsed.mod || parsed.meta || parsed.control || parsed.alt)) {
      continue
    }
    const accelerator = toElectronAccelerator(binding, process.platform)
    if (accelerator) {
      return accelerator
    }
  }
  return null
}

function tryRegister(accelerator: string, onPress: () => void): boolean {
  try {
    return globalShortcut.register(accelerator, onPress)
  } catch {
    // Electron throws on a key name it doesn't know.
    return false
  }
}
