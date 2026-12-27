import {
  NO_DESKTOP_MIRROR,
  parseDesktopMirrorChoice,
  pickDesktopMirrorSettings,
  pickDesktopMirrorUi,
  type DesktopMirrorChoice,
  type DesktopMirrorSettings,
  type DesktopMirrorUi
} from '../../../../../shared/settings/desktop-mirror-settings'
import type { KeybindingOverrides } from '../../../../../shared/keybindings/types'
import type { GlobalSettings } from '../../../../../shared/settings/global-settings-types'
import { callRuntimeResult } from '../../runtime/client/web-runtime-calls'
import { SETTINGS_STORAGE_KEY, readJson, writeJson } from '../web-storage'

const MIRROR_STORAGE_KEY = 'topo.web.desktopMirror.v1'

export type DesktopMirrorSnapshot = {
  settings: DesktopMirrorSettings
  ui: DesktopMirrorUi
  keybindings: KeybindingOverrides | null
}

function readStoredChoice(): DesktopMirrorChoice {
  try {
    const raw = window.localStorage.getItem(MIRROR_STORAGE_KEY)
    const parsed: Partial<DesktopMirrorChoice> = raw ? JSON.parse(raw) : {}
    return { settings: parsed.settings === true, layout: parsed.layout === true }
  } catch {
    return NO_DESKTOP_MIRROR
  }
}

/** The session link carries `mirror=` once; it is kept so reloads after the address bar is cleared still mirror. */
export function desktopMirrorChoice(): DesktopMirrorChoice {
  // Test and non-browser hosts may stub window without a location.
  const hash = (window.location?.hash ?? '').replace(/^#/, '')
  const fromLink = hash ? new URLSearchParams(hash).get('mirror') : null
  if (fromLink === null) {
    return readStoredChoice()
  }
  const choice = parseDesktopMirrorChoice(fromLink)
  try {
    window.localStorage.setItem(MIRROR_STORAGE_KEY, JSON.stringify(choice))
  } catch {
    // Storage may be full or denied; the link still mirrors until the next reload.
  }
  return choice
}

/** Null when not mirroring, or the call fails (unpaired, or a host that predates mirroring): callers then keep browser-local values. */
export async function readDesktopMirror(): Promise<DesktopMirrorSnapshot | null> {
  const choice = desktopMirrorChoice()
  if (!choice.settings && !choice.layout) {
    return null
  }
  try {
    const result = await callRuntimeResult<Partial<DesktopMirrorSnapshot>>(
      'settings.getDesktopMirror',
      undefined,
      15_000
    )
    return {
      settings: choice.settings ? pickDesktopMirrorSettings(result.settings) : {},
      ui: choice.layout ? pickDesktopMirrorUi(result.ui) : {},
      keybindings: choice.settings ? (result.keybindings ?? null) : null
    }
  } catch {
    return null
  }
}

/** Lays the host desktop's preferences over the browser's and keeps them, so sync reads see them too. */
export async function withDesktopMirrorSettings(settings: GlobalSettings): Promise<GlobalSettings> {
  const mirrored = (await readDesktopMirror())?.settings
  if (!mirrored || Object.keys(mirrored).length === 0) {
    return settings
  }
  try {
    writeJson(SETTINGS_STORAGE_KEY, { ...readJson<object>(SETTINGS_STORAGE_KEY, {}), ...mirrored })
  } catch {
    // A full or denied store still shows the desktop's values for this read.
  }
  return { ...settings, ...mirrored }
}

/** Best effort: the browser has already applied the change locally, so a host that refuses leaves it local. */
export async function writeDesktopMirrorSettings(updates: object): Promise<void> {
  const patch = pickDesktopMirrorSettings(updates)
  if (!desktopMirrorChoice().settings || Object.keys(patch).length === 0) {
    return
  }
  await callRuntimeResult('settings.updateDesktopMirror', patch, 15_000).catch(() => undefined)
}

export async function writeDesktopMirrorUi(updates: object): Promise<void> {
  const patch = pickDesktopMirrorUi(updates)
  if (!desktopMirrorChoice().layout || Object.keys(patch).length === 0) {
    return
  }
  await callRuntimeResult('settings.updateDesktopMirrorUi', patch, 15_000).catch(() => undefined)
}

export async function writeDesktopMirrorKeybinding(
  actionId: string,
  bindings: string[] | null
): Promise<void> {
  if (!desktopMirrorChoice().settings) {
    return
  }
  await callRuntimeResult(
    'settings.setDesktopMirrorKeybinding',
    { actionId, bindings },
    15_000
  ).catch(() => undefined)
}
