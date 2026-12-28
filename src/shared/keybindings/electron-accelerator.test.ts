import { describe, expect, it } from 'vitest'
import { toElectronAccelerator } from './electron-accelerator'

describe('toElectronAccelerator', () => {
  it('spells Mod for each platform', () => {
    expect(toElectronAccelerator('Mod+Alt+Space', 'win32')).toBe('Ctrl+Alt+Space')
    expect(toElectronAccelerator('Mod+Alt+Space', 'linux')).toBe('Ctrl+Alt+Space')
    expect(toElectronAccelerator('Mod+Shift+ArrowUp', 'darwin')).toBe('Cmd+Shift+Up')
    expect(toElectronAccelerator('Ctrl+Shift+Space', 'darwin')).toBe('Ctrl+Shift+Space')
  })

  it('rejects chords Electron cannot register', () => {
    expect(toElectronAccelerator('nonsense+', 'win32')).toBeNull()
  })
})
