import {
  TOPO_PROFILE_AUTH_STATUS_CHANGED_CHANNEL,
  TOPO_PROFILE_SIGN_IN_PROGRESS_CHANGED_CHANNEL
} from '../topo-profiles/topo-profile-channels'

export const TOPO_PROFILE_ACTION_CHANNELS = [
  'topoProfiles:createLocal',
  'topoProfiles:switch',
  'topoProfiles:transferProject',
  'topoProfiles:findProjectProfiles',
  'topoProfiles:createCloudLinked'
] as const

export const TOPO_SIGN_IN_CHANNELS = [
  'topoProfiles:connectCurrent',
  'topoProfiles:cancelSignIn'
] as const

export const TOPO_ACCOUNT_SESSION_CHANNELS = [
  'topoProfiles:refreshAuth',
  'topoProfiles:signOutCurrent',
  'topoProfiles:selectOrg',
  'topoProfiles:openCloudConsole'
] as const

export const TOPO_ACCOUNT_DELETION_CHANNELS = [
  'topoProfiles:accountDeletionPreview',
  'topoProfiles:accountDeletionStart'
] as const

export const BACKEND_TOPO_PROFILES_IPC_INVOKE_CHANNELS = [
  'topoProfiles:authStatus',
  'topoProfiles:signInProgress',
  ...TOPO_PROFILE_ACTION_CHANNELS,
  ...TOPO_SIGN_IN_CHANNELS,
  ...TOPO_ACCOUNT_SESSION_CHANNELS,
  ...TOPO_ACCOUNT_DELETION_CHANNELS
] as const

export const BACKEND_TOPO_PROFILES_HOST_SEND_CHANNELS = [
  TOPO_PROFILE_AUTH_STATUS_CHANGED_CHANNEL,
  TOPO_PROFILE_SIGN_IN_PROGRESS_CHANGED_CHANNEL
] as const
