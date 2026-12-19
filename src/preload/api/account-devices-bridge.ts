import { ipcRenderer } from 'electron'
import { subscribeToIpc } from './subscribe-to-ipc'
import type { AccountDevicesState } from '../../shared/account-devices/account-devices-state'
import type { PreloadApi } from '../api-types'

export const accountDevicesApi = {
  state: () => ipcRenderer.invoke('accountDevices:state'),
  onChanged: (callback) => {
    const listener = (_event: Electron.IpcRendererEvent, state: AccountDevicesState) =>
      callback(state)
    return subscribeToIpc('accountDevices:changed', listener)
  },
  refresh: () => ipcRenderer.invoke('accountDevices:refresh'),
  revoke: (args) => ipcRenderer.invoke('accountDevices:revoke', args),
  relink: (args) => ipcRenderer.invoke('accountDevices:relink', args)
} satisfies NonNullable<PreloadApi['accountDevices']>
