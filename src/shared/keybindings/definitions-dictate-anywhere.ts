import type { KeybindingDefinition } from './types'

export const DICTATE_ANYWHERE_DEFINITION: KeybindingDefinition = {
  // Main registers it with the OS while Settings > Voice allows it; no in-app handler reads it.
  id: 'voice.dictationAnywhere',
  title: 'Dictate in Any App',
  group: 'Global',
  scope: 'global',
  searchKeywords: ['shortcut', 'dictation', 'voice', 'system', 'anywhere', 'microphone'],
  // macOS switches input sources with Ctrl+Option+Space.
  defaultBindings: {
    darwin: ['Ctrl+Shift+Space'],
    linux: ['Mod+Shift+Space'],
    win32: ['Mod+Shift+Space']
  }
}
