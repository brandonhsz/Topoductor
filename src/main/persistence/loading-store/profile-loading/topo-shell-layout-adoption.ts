import type { PersistedState } from '../../../../shared/topo-profiles/persisted-state-types'
import { isTelemetryOnlyProfile } from './new-profile-cohort-seeds'

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * Moves a saved profile onto the app rail once, with the rail intro retired; one saved before the Topo shell also gets
 * the workspace Summary as its open panel. Later choices stick because the guards stay set.
 */
export function adoptAppRailLayout(
  state: PersistedState,
  savedSettings: Record<string, unknown> | undefined
): PersistedState | null {
  if (savedSettings?.appRailLayoutDefaultedOn === true) {
    return null
  }
  return {
    ...state,
    settings: {
      ...state.settings,
      experimentalAppRail: true,
      topoShellLayoutDefaultedOn: true,
      appRailLayoutDefaultedOn: true
    },
    ui: {
      ...state.ui,
      appRailIntroSeen: true,
      ...(savedSettings?.topoShellLayoutDefaultedOn === true ? {} : { rightSidebarTab: 'summary' })
    }
  }
}

/** New profiles start on the rail from defaults; only a profile saved before it moves. */
export function adoptAppRailLayoutOnLoad(
  state: PersistedState,
  savedProfile: unknown,
  runtime: { load: { requestSave(): void } }
): PersistedState {
  if (!isRecord(savedProfile) || isTelemetryOnlyProfile(savedProfile)) {
    return state
  }
  const adopted = adoptAppRailLayout(
    state,
    isRecord(savedProfile.settings) ? savedProfile.settings : undefined
  )
  if (!adopted) {
    return state
  }
  runtime.load.requestSave()
  return adopted
}
