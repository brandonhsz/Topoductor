import { formatKeybindingList } from '../../shared/keybindings/formatting'
import { toElectronAccelerator } from '#shared/keybindings/electron-accelerator'

type ShortcutHintMenuItemFields = Pick<
  Electron.MenuItemConstructorOptions,
  'label' | 'accelerator' | 'registerAccelerator'
>

/** Display-only shortcut hint; the renderer, not a native accelerator, owns the key. */
export function appMenuShortcutHint(
  label: string,
  bindings: readonly string[],
  platform: NodeJS.Platform
): ShortcutHintMenuItemFields {
  if (platform === 'darwin') {
    return bindings.length > 0
      ? { label: `${label}\t${formatKeybindingList(bindings, platform)}` }
      : { label }
  }
  // Chromium's views menus draw a label tab as a literal arrow (#34491); show the first binding natively instead.
  const accelerator = bindings
    .map((binding) => toElectronAccelerator(binding, platform))
    .find((value) => value !== null)
  return accelerator ? { label, accelerator, registerAccelerator: false } : { label }
}
