import { describe, expect, it } from 'vitest'
import { getEffectiveKeybindingsForAction } from './effective'
import { findKeybindingConflicts } from './formatting'
import { keybindingMatchesAction } from './matching'
import type { KeybindingActionId } from './types'

const WINDOWS_DEFAULTS: [KeybindingActionId, string][] = [
  ['app.settings', 'Alt+Shift+S'],
  ['workspace.rename', 'Alt+Shift+W'],
  ['sidebar.ports.toggle', 'Alt+Shift+P'],
  ['tab.newAgent', 'Alt+Shift+T'],
  ['tab.newBrowserSplitRight', 'Alt+Shift+B'],
  ['tab.rename', 'Alt+Shift+L']
]

describe('Windows default shortcuts', () => {
  it('binds them without a conflict on Windows and leaves Linux unbound', () => {
    for (const [action, binding] of WINDOWS_DEFAULTS) {
      expect(getEffectiveKeybindingsForAction(action, 'win32')).toEqual([binding])
      expect(getEffectiveKeybindingsForAction(action, 'linux')).toEqual([])
    }
    expect(
      findKeybindingConflicts(
        'win32',
        {},
        {
          relevantActionIds: WINDOWS_DEFAULTS.map(([action]) => action),
          includeMainProcessInterception: true
        }
      )
    ).toEqual([])
  })

  it('matches the letter each layout types', () => {
    const input = { key: 'S', code: 'KeyS', altKey: true, shiftKey: true }
    expect(keybindingMatchesAction('app.settings', input, 'win32')).toBe(true)
    expect(
      keybindingMatchesAction('app.settings', { ...input, key: 's', shiftKey: false }, 'win32')
    ).toBe(false)
  })

  it('gives the chord to a binding the user already had on Windows, but not on macOS', () => {
    const claimed = { 'tab.close': ['Alt+Shift+T', 'Mod+Alt+T'] }
    expect(getEffectiveKeybindingsForAction('tab.newAgent', 'win32', claimed)).toEqual([])
    expect(getEffectiveKeybindingsForAction('tab.newAgent', 'darwin', claimed)).toEqual([
      'Mod+Alt+T'
    ])
  })
})
