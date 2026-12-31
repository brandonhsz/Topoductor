import { ipcRenderer } from 'electron'
import type { PreloadApi } from '../../api-types'
import {
  TOPO_PROFILE_AUTH_STATUS_CHANGED_CHANNEL,
  TOPO_PROFILE_SIGN_IN_PROGRESS_CHANGED_CHANNEL
} from '#shared/topo-profiles/topo-profile-channels'
import type {
  TopoCloudSignInProgress,
  TopoProfileListResult,
  SwitchTopoProfileResult,
  TransferTopoProfileProjectResult
} from '#shared/topo-profiles/topo-profiles'
import { prepareAndInvokeAppRestart } from '../../renderer/restart/renderer-restart-wiring'
import { awaitBeforeUnloadCheckpoint } from '../../renderer/renderer-runtime'

export const topoProfilesApi = {
  initialManagedDevice: process.argv.includes('--orca-managed-device'),
  list: () => ipcRenderer.invoke('topoProfiles:list'),
  authStatus: () => ipcRenderer.invoke('topoProfiles:authStatus'),
  onAuthStatusChanged: (callback: () => void): (() => void) => {
    const listener = (): void => callback()
    ipcRenderer.on(TOPO_PROFILE_AUTH_STATUS_CHANGED_CHANNEL, listener)
    return () => ipcRenderer.removeListener(TOPO_PROFILE_AUTH_STATUS_CHANGED_CHANNEL, listener)
  },
  onSignInProgressChanged: (
    callback: (progress: TopoCloudSignInProgress | null) => void
  ): (() => void) => {
    const listener = (_event: unknown, progress: TopoCloudSignInProgress | null): void =>
      callback(progress)
    ipcRenderer.on(TOPO_PROFILE_SIGN_IN_PROGRESS_CHANGED_CHANNEL, listener)
    return () => ipcRenderer.removeListener(TOPO_PROFILE_SIGN_IN_PROGRESS_CHANGED_CHANNEL, listener)
  },
  createLocal: (args) => ipcRenderer.invoke('topoProfiles:createLocal', args),
  createCloudLinked: (args) => ipcRenderer.invoke('topoProfiles:createCloudLinked', args),
  switchProfile: (args) =>
    prepareAndInvokeAppRestart(
      window,
      (): Promise<SwitchTopoProfileResult> => ipcRenderer.invoke('topoProfiles:switch', args),
      awaitBeforeUnloadCheckpoint,
      (result) => result.status !== 'already-active'
    ),
  transferProject: async (args) => {
    const invoke = (): Promise<TransferTopoProfileProjectResult> =>
      ipcRenderer.invoke('topoProfiles:transferProject', args)
    if (args.mode !== 'move') {
      return invoke()
    }
    const current: TopoProfileListResult = await ipcRenderer.invoke('topoProfiles:list')
    if (args.sourceProfileId !== current.activeProfileId) {
      return invoke()
    }
    return prepareAndInvokeAppRestart(
      window,
      invoke,
      awaitBeforeUnloadCheckpoint,
      (result) => result.status === 'transferred' && result.appExit !== undefined
    )
  },
  findProjectProfiles: (args) => ipcRenderer.invoke('topoProfiles:findProjectProfiles', args),
  connectCurrent: () => ipcRenderer.invoke('topoProfiles:connectCurrent'),
  signInProgress: () => ipcRenderer.invoke('topoProfiles:signInProgress'),
  cancelSignIn: () => ipcRenderer.invoke('topoProfiles:cancelSignIn'),
  refreshAuth: () => ipcRenderer.invoke('topoProfiles:refreshAuth'),
  signOutCurrent: (args) => ipcRenderer.invoke('topoProfiles:signOutCurrent', args),
  selectOrg: (args) => ipcRenderer.invoke('topoProfiles:selectOrg', args),
  orgMembersList: (args) => ipcRenderer.invoke('topoProfiles:orgMembersList', args),
  orgMemberInvite: (args) => ipcRenderer.invoke('topoProfiles:orgMemberInvite', args),
  orgInviteRevoke: (args) => ipcRenderer.invoke('topoProfiles:orgInviteRevoke', args),
  orgMemberChangeRole: (args) => ipcRenderer.invoke('topoProfiles:orgMemberChangeRole', args),
  orgMemberRemove: (args) => ipcRenderer.invoke('topoProfiles:orgMemberRemove', args),
  openCloudConsole: (args) => ipcRenderer.invoke('topoProfiles:openCloudConsole', args),
  accountDeletionPreview: () => ipcRenderer.invoke('topoProfiles:accountDeletionPreview'),
  accountDeletionStart: (args) => ipcRenderer.invoke('topoProfiles:accountDeletionStart', args)
} satisfies PreloadApi['topoProfiles']
