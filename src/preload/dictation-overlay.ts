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
  act: (action) => ipcRenderer.invoke('dictationOverlay:act', action),
  fit: (size) => ipcRenderer.invoke('dictationOverlay:fit', size),
  drag: (grabbed) => ipcRenderer.invoke('dictationOverlay:drag', grabbed),
  endDrag: () => ipcRenderer.invoke('dictationOverlay:endDrag'),
  openMenu: () => ipcRenderer.invoke('dictationOverlay:openMenu')
}

contextBridge.exposeInMainWorld('dictationOverlayHost', dictationOverlayHost)
