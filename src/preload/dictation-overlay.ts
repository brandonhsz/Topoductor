import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import type {
  SystemDictationOverlayHost,
  SystemDictationOverlayState
} from '../shared/speech/dictation/system-dictation-types'

const dictationOverlayHost: SystemDictationOverlayHost = {
  getState: () => ipcRenderer.invoke('dictationOverlay:getState'),
  onState: (listener) => {
    const deliver = (_event: IpcRendererEvent, state: SystemDictationOverlayState): void =>
      listener(state)
    ipcRenderer.on('dictationOverlay:state', deliver)
    return () => ipcRenderer.off('dictationOverlay:state', deliver)
  },
  act: (action) => ipcRenderer.invoke('dictationOverlay:act', action)
}

contextBridge.exposeInMainWorld('dictationOverlayHost', dictationOverlayHost)
