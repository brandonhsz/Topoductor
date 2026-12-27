import { accentedLetterKeyToken, parseKeybinding } from '../../shared/keybindings/parser'

const ELECTRON_KEY_TOKENS: Record<string, string> = {
  BracketLeft: '[',
  BracketRight: ']',
  Minus: '-',
  Underscore: '_',
  Equal: '=',
  Plus: 'Plus',
  Comma: ',',
  Period: '.',
  Slash: '/',
  Backslash: '\\',
  Semicolon: ';',
  Quote: "'",
  Backquote: '`',
  ArrowLeft: 'Left',
  ArrowRight: 'Right',
  ArrowUp: 'Up',
  ArrowDown: 'Down',
  NumpadAdd: 'numadd',
  NumpadSubtract: 'numsub'
}

/** A Topo keybinding as Electron spells it, or null for double taps and other chords Electron lacks. */
export function toElectronAccelerator(binding: string, platform: NodeJS.Platform): string | null {
  const parsed = parseKeybinding(binding)
  if (!parsed || parsed.doubleTapModifier || !parsed.key) {
    return null
  }
  // Electron rejects accelerators with non-ASCII keys.
  if (accentedLetterKeyToken(parsed.key)) {
    return null
  }
  const mac = platform === 'darwin'
  const parts: string[] = []
  if (parsed.control || (parsed.mod && !mac)) {
    parts.push('Ctrl')
  }
  if (parsed.meta || (parsed.mod && mac)) {
    parts.push(mac ? 'Cmd' : 'Super')
  }
  if (parsed.alt) {
    parts.push('Alt')
  }
  if (parsed.shift) {
    parts.push('Shift')
  }
  parts.push(ELECTRON_KEY_TOKENS[parsed.key] ?? parsed.key)
  return parts.join('+')
}
