import { app } from 'electron'
import { z } from 'zod'
import { lazyZodSchema } from '#shared/schema/lazy-zod-schema'
import type { KeybindingOverrides } from '#shared/keybindings/types'
import { getEffectiveKeybindingsForAction } from '#shared/keybindings/effective'
import { dictationShortcutMode } from '#shared/speech/dictation/dictation-shortcut-mode'
import type { NativeSettingsProjection } from '../../core-desktop/native-settings-projection'
import { registerLazyIpcHandleGroup } from '../lazy-ipc-handle-group'
import { onKeybindingsBroadcast } from '../../keybindings/keybindings-broadcast'
import { quitAttemptCoordinator } from '../../window/quit-attempt-coordinator'
import { sendToAllFullWindows } from '../../window/app-window-routing'
import { SYSTEM_DICTATION_IPC_CHANNELS } from './system-dictation-ipc-channels'

const Anchor = lazyZodSchema(() => z.object({ x: z.number().int(), y: z.number().int() }))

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
    const [
      { ControllerShortcut },
      { DictationHistory },
      { SystemDictation },
      { SystemDictationShortcut }
    ] = await Promise.all([
      import('../../speech/system-dictation/controller-shortcut'),
      import('../../speech/system-dictation/dictation-history'),
      import('../../speech/system-dictation/system-dictation'),
      import('../../speech/system-dictation/system-dictation-shortcut')
    ])
    const history = new DictationHistory()
    const dictation = new SystemDictation({
      remember: (text, app) => {
        if (nativeSettings.getSettings().voice?.systemWideHistory !== false) {
          history
            .add(text, app)
            .catch((error: unknown) => console.warn('[system-dictation] history not saved', error))
        }
      },
      shortcutMode: () => dictationShortcutMode(nativeSettings.getSettings().voice),
      pillOnlyWhileDictating: () =>
        nativeSettings.getSettings().voice?.systemWidePillOnlyWhileDictating === true,
      readAnchor: () => {
        // Saved state may be hand-edited or from another build; a bad anchor falls back to the default spot.
        const anchor = Anchor.safeParse(nativeSettings.getUI().dictationPillAnchor)
        return anchor.success ? anchor.data : null
      },
      saveAnchor: (dictationPillAnchor) =>
        void nativeSettings.requestCoreWrite({ kind: 'ui', updates: { dictationPillAnchor } })
    })
    // Quitting closes the pill before Topo's own windows can cancel the quit.
    quitAttemptCoordinator.registerParticipant({ onQuitAttemptAborted: () => dictation.draw() })
    const press = (isHeld?: () => boolean): void => {
      dictation
        .press(isHeld)
        .catch((error: unknown) => console.warn('[system-dictation] could not start', error))
    }
    const shortcut = new SystemDictationShortcut(() => press())
    const controller = new ControllerShortcut(press)
    const sync = (): void => {
      dictation.setEnabled(isEnabled())
      const { voice } = nativeSettings.getSettings()
      controller.sync((isEnabled() && voice?.systemWideControllerButtons) || [])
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
      controller.release()
      dictation.setEnabled(false)
    })
    return { dictation, history, shortcut, controller, sync }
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
    registerSystemDictationHandlers(service, ipc)
  })
  nativeSettings.onSettingsChanged((updates) => {
    if ('voice' in updates) {
      sync()
    }
  })
  onKeybindingsBroadcast(sync)
  sync()
}
