import { describe, expect, it } from 'vitest'
import {
  formatDesktopMirrorChoice,
  parseDesktopMirrorChoice,
  pickDesktopMirrorSettings,
  pickDesktopMirrorUi
} from './desktop-mirror-settings'

describe('desktop mirror settings', () => {
  it('keeps only allowlisted keys with JSON values of the desktop kind', () => {
    expect(
      pickDesktopMirrorSettings(
        {
          theme: 'dark',
          terminalFontSize: '14',
          terminalFontFamily: 'JetBrains Mono',
          workspaceDir: '/tmp/elsewhere',
          cloudWebSessionsEnabled: true
        },
        { theme: 'system', terminalFontSize: 13 }
      )
    ).toEqual({ theme: 'dark', terminalFontFamily: 'JetBrains Mono' })
  })

  it('drops non-JSON values and host-relative layout fields', () => {
    expect(
      pickDesktopMirrorUi({
        sidebarOpen: false,
        uiZoomLevel: Number.NaN,
        workspaceHostOrder: ['local'],
        manualRepoOrder: ['r1', 'r2']
      })
    ).toEqual({ sidebarOpen: false, manualRepoOrder: ['r1', 'r2'] })
  })

  it('round-trips the link choice', () => {
    expect(parseDesktopMirrorChoice('layout, settings')).toEqual({ settings: true, layout: true })
    expect(parseDesktopMirrorChoice(null)).toEqual({ settings: false, layout: false })
    expect(formatDesktopMirrorChoice({ settings: true, layout: false })).toBe('settings')
  })
})
