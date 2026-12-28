// A Topo Cloud web session that mirrors this host's desktop app reads and writes its preferences here.
import {
  pickDesktopMirrorSettings,
  pickDesktopMirrorUi
} from '../../../../../shared/settings/desktop-mirror-settings'
import { isKeybindingActionId } from '../../../../../shared/keybindings/definitions'
import {
  DesktopMirrorKeybindingSet,
  DesktopMirrorPatch
} from '../../../../../shared/rpc-contract/client-ui/desktop-mirror-params'
import { getDesktopMirrorKeybindings } from '../../../../keybindings/desktop-mirror-keybindings'
import { defineMethod, InvalidArgumentError } from '../../core'

export const DESKTOP_MIRROR_METHODS = [
  defineMethod({
    name: 'settings.getDesktopMirror',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'refused', teammate: 'refused' },
    params: null,
    handler: (_params, { runtime }) => {
      const settings = runtime.parts.host.requireStore().getSettings()
      return {
        settings: pickDesktopMirrorSettings(settings),
        ui: pickDesktopMirrorUi(runtime.parts.commands.getUIState()),
        keybindings: getDesktopMirrorKeybindings()?.getSnapshot().overrides ?? null
      }
    }
  }),
  defineMethod({
    name: 'settings.updateDesktopMirror',
    permission: 'settings-write',
    share: 'not-shared',
    callers: { phone: 'refused', teammate: 'refused' },
    params: DesktopMirrorPatch,
    handler: (params, { runtime }) => {
      const store = runtime.parts.host.requireStore()
      const current = store.getSettings()
      const patch = pickDesktopMirrorSettings(params, current)
      if (Object.keys(patch).length > 0) {
        store.updateSettings?.(patch, { notifyListeners: true })
      }
      return { settings: pickDesktopMirrorSettings(store.getSettings()) }
    }
  }),
  defineMethod({
    name: 'settings.updateDesktopMirrorUi',
    permission: 'settings-write',
    share: 'not-shared',
    callers: { phone: 'refused', teammate: 'refused' },
    params: DesktopMirrorPatch,
    handler: (params, { runtime }) => {
      const patch = pickDesktopMirrorUi(params, runtime.parts.commands.getUIState())
      const ui =
        Object.keys(patch).length > 0
          ? runtime.parts.commands.updateUIState(patch)
          : runtime.parts.commands.getUIState()
      return { ui: pickDesktopMirrorUi(ui) }
    }
  }),
  defineMethod({
    name: 'settings.setDesktopMirrorKeybinding',
    permission: 'settings-write',
    share: 'not-shared',
    callers: { phone: 'refused', teammate: 'refused' },
    params: DesktopMirrorKeybindingSet,
    handler: (params) => {
      const keybindings = getDesktopMirrorKeybindings()
      if (!keybindings) {
        throw new InvalidArgumentError('This host has no desktop shortcuts to change.')
      }
      if (!isKeybindingActionId(params.actionId)) {
        throw new InvalidArgumentError('Unknown shortcut action.')
      }
      return {
        keybindings: keybindings.setActionBindings(params.actionId, params.bindings).overrides
      }
    }
  })
]
