import { ipcRenderer } from 'electron'
import type {
  SystemDictationAction,
  SystemDictationNotice,
  SystemDictationPresentation,
  SystemDictationRefusal,
  SystemDictationShortcutStatus,
  SystemDictationTypeResult
} from '../../../shared/speech/dictation/system-dictation-types'
import { subscribeToIpc } from '../subscribe-to-ipc'

/** Dictation into whichever app has focus; only the main window is asked to run it. */
export type SystemDictationApi = {
  getShortcutStatus: () => Promise<SystemDictationShortcutStatus>
  onShortcutStatus: (listener: (status: SystemDictationShortcutStatus) => void) => () => void
  onStart: (listener: () => void) => () => void
  /** The focused app can't be typed into, so nothing started. */
  onRefused: (listener: (refusal: SystemDictationRefusal) => void) => () => void
  onAction: (listener: (action: SystemDictationAction) => void) => () => void
  type: (text: string) => Promise<SystemDictationTypeResult>
  /** Draws the floating pill; null ends the dictation. */
  present: (presentation: SystemDictationPresentation | null) => Promise<void>
  notice: (notice: SystemDictationNotice) => Promise<void>
}

export const systemDictationApi: SystemDictationApi = {
  getShortcutStatus: () => ipcRenderer.invoke('systemDictation:getShortcutStatus'),
  onShortcutStatus: (listener) =>
    subscribeToIpc(
      'systemDictation:shortcutStatus',
      (_event: Electron.IpcRendererEvent, status: SystemDictationShortcutStatus) => listener(status)
    ),
  onStart: (listener) => subscribeToIpc('systemDictation:start', () => listener()),
  onRefused: (listener) =>
    subscribeToIpc(
      'systemDictation:refused',
      (_event: Electron.IpcRendererEvent, refusal: SystemDictationRefusal) => listener(refusal)
    ),
  onAction: (listener) =>
    subscribeToIpc(
      'systemDictation:action',
      (_event: Electron.IpcRendererEvent, action: SystemDictationAction) => listener(action)
    ),
  type: (text) => ipcRenderer.invoke('systemDictation:type', text),
  present: (presentation) => ipcRenderer.invoke('systemDictation:present', presentation),
  notice: (notice) => ipcRenderer.invoke('systemDictation:notice', notice)
}
