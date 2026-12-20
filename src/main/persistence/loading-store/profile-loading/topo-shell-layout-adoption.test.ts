import { describe, expect, it } from 'vitest'
import { getDefaultPersistedState } from '../../../../shared/topo-profiles/constants'
import { adoptTopoShellLayout } from './topo-shell-layout-adoption'

function railProfile() {
  const state = getDefaultPersistedState('/home/user')
  return {
    ...state,
    settings: { ...state.settings, experimentalAppRail: true, experimentalActivityCenter: true },
    ui: { ...state.ui, appRailIntroSeen: false, rightSidebarTab: 'explorer' as const }
  }
}

describe('adoptTopoShellLayout', () => {
  it('moves a saved rail profile onto the Topo shell once', () => {
    const adopted = adoptTopoShellLayout(railProfile(), { experimentalAppRail: true })
    expect(adopted?.settings).toMatchObject({
      experimentalAppRail: false,
      experimentalActivityCenter: false,
      topoShellLayoutDefaultedOn: true
    })
    expect(adopted?.ui).toMatchObject({ appRailIntroSeen: true, rightSidebarTab: 'summary' })
  })

  it('keeps a rail opt-in made after the move', () => {
    expect(
      adoptTopoShellLayout(railProfile(), {
        experimentalAppRail: true,
        topoShellLayoutDefaultedOn: true
      })
    ).toBeNull()
  })

  it('starts new profiles on the Topo shell from defaults', () => {
    const { settings, ui } = getDefaultPersistedState('/home/user')
    expect(settings.experimentalAppRail).toBe(false)
    expect(settings.topoShellLayoutDefaultedOn).toBe(true)
    expect(ui.rightSidebarTab).toBe('summary')
  })
})
