import type { PersistedState } from '../../../../shared/topo-profiles/persisted-state-types'
import { isTelemetryOnlyProfile } from './new-profile-cohort-seeds'

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * Moves a saved profile onto the Topo shell once: top bar instead of the app rail, the rail intro retired, and the
 * workspace Summary as the open panel. Later choices stick because the guard stays set.
 */
export function adoptTopoShellLayout(
  state: PersistedState,
  savedSettings: Record<string, unknown> | undefined
): PersistedState | null {
  if (savedSettings?.topoShellLayoutDefaultedOn === true) {
    return null
  }
  return {
    ...state,
    settings: {
      ...state.settings,
      experimentalAppRail: false,
      experimentalActivityCenter: false,
      topoShellLayoutDefaultedOn: true
    },
    ui: { ...state.ui, appRailIntroSeen: true, rightSidebarTab: 'summary' }
  }
}

/** New profiles start on the Topo shell from defaults; only a profile saved before it moves. */
export function adoptTopoShellLayoutOnLoad(
  state: PersistedState,
  savedProfile: unknown,
  runtime: { loadNeedsSave: boolean }
): PersistedState {
  if (!isRecord(savedProfile) || isTelemetryOnlyProfile(savedProfile)) {
    return state
  }
  const adopted = adoptTopoShellLayout(
    state,
    isRecord(savedProfile.settings) ? savedProfile.settings : undefined
  )
  if (!adopted) {
    return state
  }
  runtime.loadNeedsSave = true
  return adopted
}
