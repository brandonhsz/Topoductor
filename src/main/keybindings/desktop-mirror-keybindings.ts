import type { KeybindingService } from './keybinding-service'

// The desktop installs its service here; a headless `topo serve` has none, so mirrors get no shortcuts.
let desktopKeybindings: Pick<KeybindingService, 'getSnapshot' | 'setActionBindings'> | null = null

export function setDesktopMirrorKeybindings(
  service: Pick<KeybindingService, 'getSnapshot' | 'setActionBindings'> | null
): void {
  desktopKeybindings = service
}

export function getDesktopMirrorKeybindings(): typeof desktopKeybindings {
  return desktopKeybindings
}
