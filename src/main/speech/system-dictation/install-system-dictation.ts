import { app } from 'electron'
import type { KeybindingOverrides } from '../../../shared/keybindings/types'
import { getEffectiveKeybindingsForAction } from '../../../shared/keybindings/effective'
import type { NativeSettingsProjection } from '../../core-desktop/native-settings-projection'
import { registerLazyIpcHandleGroup } from '../../ipc/lazy-ipc-handle-group'
import { onKeybindingsBroadcast } from '../../keybindings/keybindings-broadcast'
import { sendToAllFullWindows } from '../../window/app-window-routing'
import { SYSTEM_DICTATION_IPC_CHANNELS } from './system-dictation-ipc-channels'

/** Registers the shortcut while the setting is on; nothing heavier loads until then. */
export function installSystemDictation(
  nativeSettings: NativeSettingsProjection,
  getKeybindings: () => KeybindingOverrides | undefined
): void {
  const isEnabled = (): boolean => {
    const { voice } = nativeSettings.getSettings()
    return voice?.enabled === true && voice.systemWide === true
  }
  const create = async () => {
    const [{ SystemDictation }, { SystemDictationShortcut }] = await Promise.all([
      import('./system-dictation'),
      import('./system-dictation-shortcut')
    ])
    const dictation = new SystemDictation()
    const shortcut = new SystemDictationShortcut(() => {
      dictation
        .press()
        .catch((error: unknown) => console.warn('[system-dictation] could not start', error))
    })
    const sync = (): void => {
      if (!isEnabled()) {
        dictation.dispose()
      }
      const before = shortcut.status
      const status = shortcut.sync(
        isEnabled(),
        getEffectiveKeybindingsForAction(
          'voice.dictationAnywhere',
          process.platform,
          getKeybindings()
        )
      )
      if (status !== before) {
        sendToAllFullWindows('systemDictation:shortcutStatus', status)
      }
    }
    app.once('will-quit', () => {
      shortcut.release()
      dictation.dispose()
    })
    return { dictation, shortcut, sync }
  }
  let loaded: ReturnType<typeof create> | null = null
  const load = (): ReturnType<typeof create> => (loaded ??= create())
  const sync = (): void => {
    if (loaded || isEnabled()) {
      load()
        .then((service) => service.sync())
        .catch((error: unknown) => console.warn('[system-dictation] could not load', error))
    }
  }

  registerLazyIpcHandleGroup(SYSTEM_DICTATION_IPC_CHANNELS, async (ipc) => {
    const [{ registerSystemDictationHandlers }, service] = await Promise.all([
      import('./system-dictation-ipc'),
      load()
    ])
    service.sync()
    registerSystemDictationHandlers(service.dictation, () => service.shortcut.status, ipc)
  })
  nativeSettings.onSettingsChanged((updates) => {
    if ('voice' in updates) {
      sync()
    }
  })
  onKeybindingsBroadcast(sync)
  sync()
}
