import {
  TOPO_SIGN_IN_CHANNELS,
  TOPO_ACCOUNT_SESSION_CHANNELS,
  TOPO_ACCOUNT_DELETION_CHANNELS
} from '#shared/backend/backend-topo-profiles-ipc-channels'
import type { Store } from '../../persistence/loading-store/store'
import type {
  TopoCloudSignInProgress,
  TopoProfileListResult
} from '../../../shared/topo-profiles/topo-profiles'
import { getTopoProfileListState } from '../../topo-profiles/profile-index-store'
import { isMultiProfileUiEnabled } from '../../topo-profiles/profile-ui-scope'
import type { TopoAccountService } from '../../topo-profiles/topo-account-service'
import { onTopoCloudSessionInvalidated } from '../../topo-profiles/cloud-session/profile-cloud-session-invalidation'
import {
  broadcastTopoProfileAuthStatusChanged,
  broadcastTopoProfileSignInProgressChanged,
  broadcastTeamPolicyChanges
} from './topo-profile-auth-status-broadcast'
import {
  getTopoCloudSignInProgress,
  onTopoCloudSignInProgressChanged
} from '../../topo-profiles/cloud-auth/profile-cloud-sign-in-progress'
import {
  registerLazyIpcGroup,
  type IpcHandleListener,
  type IpcHandleRegistrar
} from '../lazy-ipc-group'
import type { RegisterTopoProfileHandlersOptions } from './topo-profile-action-handlers'

const TOPO_PROFILE_ACTION_IPC_CHANNELS = [
  'topoProfiles:createLocal',
  'topoProfiles:switch',
  'topoProfiles:transferProject',
  'topoProfiles:findProjectProfiles',
  ...TOPO_SIGN_IN_CHANNELS,
  'topoProfiles:createCloudLinked',
  ...TOPO_ACCOUNT_SESSION_CHANNELS
] as const

const TOPO_PROFILE_ORG_MEMBER_IPC_CHANNELS = [
  'topoProfiles:orgMembersList',
  'topoProfiles:orgMemberInvite',
  'topoProfiles:orgInviteRevoke',
  'topoProfiles:orgMemberChangeRole',
  'topoProfiles:orgMemberRemove'
] as const

type ProfileActions = RegisterTopoProfileHandlersOptions & { store: Store }
type IsTrusted = (event: Parameters<IpcHandleListener>[0]) => boolean

export function registerDesktopTopoProfileHandlers(
  ipc: IpcHandleRegistrar,
  topoAccount: TopoAccountService,
  isTrusted: IsTrusted,
  profiles: ProfileActions
): void {
  ipc.handle('topoProfiles:list', (): TopoProfileListResult => ({
    ...getTopoProfileListState(),
    multiProfileUi: isMultiProfileUiEnabled()
  }))
  registerTopoProfileHandlers(ipc, topoAccount, isTrusted, profiles)
}

export function registerTopoProfileHandlers(
  ipc: IpcHandleRegistrar,
  topoAccount: TopoAccountService,
  isTrusted: IsTrusted,
  profiles?: ProfileActions
): () => void {
  ipc.handle('topoProfiles:authStatus', () => topoAccount.readAuthStatus())

  ipc.handle('topoProfiles:signInProgress', (): TopoCloudSignInProgress | null =>
    getTopoCloudSignInProgress()
  )

  // Push background invalidation; re-entering onAuthMutation would loop into the relay coordinator that just failed.
  const stopInvalidation = onTopoCloudSessionInvalidated(broadcastTopoProfileAuthStatusChanged)
  const stopPolicy = broadcastTeamPolicyChanges()
  const stopProgress = onTopoCloudSignInProgressChanged(broadcastTopoProfileSignInProgressChanged)

  const channels = profiles
    ? TOPO_PROFILE_ACTION_IPC_CHANNELS
    : ([...TOPO_SIGN_IN_CHANNELS, ...TOPO_ACCOUNT_SESSION_CHANNELS] as const)
  registerLazyIpcGroup(ipc, channels, async (actions) => {
    const { registerTopoProfileActionHandlers, registerTopoAccountActions } =
      await import('./topo-profile-action-handlers')
    if (profiles) {
      registerTopoProfileActionHandlers(profiles.store, topoAccount, profiles, actions)
    }
    registerTopoAccountActions(topoAccount, actions)
  })

  registerLazyIpcGroup(ipc, TOPO_PROFILE_ORG_MEMBER_IPC_CHANNELS, async (actions) => {
    const { registerTopoProfileOrgMemberHandlers } =
      await import('./topo-profile-org-members-handlers')
    registerTopoProfileOrgMemberHandlers(actions)
  })

  registerLazyIpcGroup(ipc, TOPO_ACCOUNT_DELETION_CHANNELS, async (actions) => {
    const { registerTopoProfileAccountDeletionHandlers } =
      await import('./topo-profile-account-deletion-handlers')
    registerTopoProfileAccountDeletionHandlers(topoAccount, actions, isTrusted)
  })
  return () => {
    stopInvalidation()
    stopPolicy()
    stopProgress()
  }
}
