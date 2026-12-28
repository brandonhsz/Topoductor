import { ipcRenderer } from 'electron'
import type { ControllerButton } from '../../../shared/speech/dictation/controller-buttons'
import type {
  SystemDictationAction,
  SystemDictationApp,
  SystemDictationHistoryEntry,
  SystemDictationMenuRequest,
  SystemDictationProgress,
  SystemDictationRefusal,
  SystemDictationShortcutStatus,
  SystemDictationTypeResult
} from '../../../shared/speech/dictation/system-dictation-types'
import { subscribeToIpc } from '../subscribe-to-ipc'

/** Dictation into whichever app has focus; only the main window is asked to run it. */
export type SystemDictationApi = {
  getShortcutStatus: () => Promise<SystemDictationShortcutStatus>
  onShortcutStatus: (listener: (status: SystemDictationShortcutStatus) => void) => () => void
  /** Lets main keep the pill on screen while this window lives. */
  attach: () => Promise<void>
  onStart: (listener: (app: SystemDictationApp | null) => void) => () => void
  /** The controller buttons pressed together next; null if canceled. */
  captureController: () => Promise<ControllerButton[] | null>
  cancelControllerCapture: () => Promise<void>
  getHistory: () => Promise<SystemDictationHistoryEntry[]>
  /** Null forgets everything. */
  forgetHistory: (id: string | null) => Promise<void>
  /** The focused app can't be typed into, so nothing started. */
  onRefused: (listener: (refusal: SystemDictationRefusal) => void) => () => void
  onAction: (listener: (action: SystemDictationAction) => void) => () => void
  onMenuRequest: (listener: (request: SystemDictationMenuRequest) => void) => () => void
  type: (text: string) => Promise<SystemDictationTypeResult>
  /** Draws the floating pill; null ends the dictation. */
  present: (progress: SystemDictationProgress | null) => Promise<void>
  /** Said on the pill: the user is in another app and would miss a toast in Topo. */
  notice: (text: string) => Promise<void>
}

export const systemDictationApi: SystemDictationApi = {
  getShortcutStatus: () => ipcRenderer.invoke('systemDictation:getShortcutStatus'),
  onShortcutStatus: (listener) =>
    subscribeToIpc(
      'systemDictation:shortcutStatus',
      (_event: Electron.IpcRendererEvent, status: SystemDictationShortcutStatus) => listener(status)
    ),
  attach: () => ipcRenderer.invoke('systemDictation:attach'),
  onStart: (listener) =>
    subscribeToIpc(
      'systemDictation:start',
      (_event: Electron.IpcRendererEvent, app: SystemDictationApp | null) => listener(app)
    ),
  captureController: () => ipcRenderer.invoke('systemDictation:captureController'),
  cancelControllerCapture: () => ipcRenderer.invoke('systemDictation:cancelControllerCapture'),
  getHistory: () => ipcRenderer.invoke('systemDictation:getHistory'),
  forgetHistory: (id) => ipcRenderer.invoke('systemDictation:forgetHistory', id),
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
  onMenuRequest: (listener) =>
    subscribeToIpc(
      'systemDictation:menuRequest',
      (_event: Electron.IpcRendererEvent, request: SystemDictationMenuRequest) => listener(request)
    ),
  type: (text) => ipcRenderer.invoke('systemDictation:type', text),
  present: (progress) => ipcRenderer.invoke('systemDictation:present', progress),
  notice: (text) => ipcRenderer.invoke('systemDictation:notice', text)
}
