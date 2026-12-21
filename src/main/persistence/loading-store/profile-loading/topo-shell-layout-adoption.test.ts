import { describe, expect, it } from 'vitest'
import { getDefaultPersistedState } from '../../../../shared/topo-profiles/constants'
import { adoptAppRailLayout } from './topo-shell-layout-adoption'

function topBarProfile() {
  const state = getDefaultPersistedState('/home/user')
  return {
    ...state,
    settings: { ...state.settings, experimentalAppRail: false },
    ui: { ...state.ui, appRailIntroSeen: false, rightSidebarTab: 'explorer' as const }
  }
}

describe('adoptAppRailLayout', () => {
  it('moves a saved top bar profile onto the rail once, keeping its open panel', () => {
    const adopted = adoptAppRailLayout(topBarProfile(), {
      experimentalAppRail: false,
      topoShellLayoutDefaultedOn: true
    })
    expect(adopted?.settings).toMatchObject({
      experimentalAppRail: true,
      experimentalActivityCenter: false,
      appRailLayoutDefaultedOn: true
    })
    expect(adopted?.ui).toMatchObject({ appRailIntroSeen: true, rightSidebarTab: 'explorer' })
  })

  it('opens the Summary panel for a profile saved before the Topo shell', () => {
    expect(adoptAppRailLayout(topBarProfile(), {})?.ui.rightSidebarTab).toBe('summary')
  })

  it('keeps a rail turned off after the move', () => {
    expect(
      adoptAppRailLayout(topBarProfile(), {
        experimentalAppRail: false,
        appRailLayoutDefaultedOn: true
      })
    ).toBeNull()
  })

  it('starts new profiles on the rail from defaults', () => {
    const { settings, ui } = getDefaultPersistedState('/home/user')
    expect(settings.experimentalAppRail).toBe(true)
    expect(settings.appRailLayoutDefaultedOn).toBe(true)
    expect(ui.rightSidebarTab).toBe('summary')
  })
})
