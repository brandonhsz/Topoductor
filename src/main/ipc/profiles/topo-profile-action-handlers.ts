import type { Store } from '../../persistence/loading-store/store'
import type {
  CreateLocalTopoProfileArgs,
  CreateLocalTopoProfileResult,
  CreateCloudLinkedTopoProfileArgs,
  CreateCloudLinkedTopoProfileResult,
  FindTopoProfileProjectsByPathArgs,
  FindTopoProfileProjectsByPathResult,
  TopoProfileAppExit,
  RefreshCurrentTopoProfileAuthResult,
  SwitchTopoProfileArgs,
  SwitchTopoProfileResult,
  TransferTopoProfileProjectArgs,
  TransferTopoProfileProjectResult,
  ConnectCurrentTopoProfileResult,
  SelectTopoProfileOrgArgs,
  SelectTopoProfileOrgResult,
  SignOutCurrentTopoProfileArgs,
  SignOutCurrentTopoProfileResult
} from '../../../shared/topo-profiles/topo-profiles'
import {
  createLocalTopoProfile,
  getTopoProfileListState,
  setActiveTopoProfile
} from '../../topo-profiles/profile-index-store'
import { initializeNewTopoProfileState } from '../../topo-profiles/storage/new-profile-state'
import { getProfileUserDataPath } from '../../topo-profiles/profile-storage-paths'
import { transferTopoProfileProject } from '../../topo-profiles/project-transfer/profile-project-transfer'
import { transferActiveProfileProject } from '../../topo-profiles/project-transfer/profile-active-transfer'
import { findTopoProfileProjectsByPath } from '../../topo-profiles/catalog/profile-project-presence'
import {
  flushActiveProfileBeforeFileMutation,
  flushActiveProfileBeforeRelaunch
} from '../../topo-profiles/storage/profile-persistence-deadline'
import { normalizeExecutionHostId } from '../../../shared/execution-host/execution-host'
import type { TopoAccountService } from '../../topo-profiles/topo-account-service'
import {
  isTopoCloudConsoleSection,
  type TopoCloudConsoleOpenResult
} from '../../../shared/topo-cloud-console'
import { cancelTopoCloudSignIn } from '../../topo-profiles/cloud-auth/profile-cloud-sign-in-progress'
import { isSignInRequiredByManagedPolicy } from '../../topo-profiles/managed-policy/managed-policy-state'
import { profileIdFromArgs } from './topo-profile-id-arg'
import type { ProfileRelaunchReason, ProfileReopenNotice } from './topo-profile-relaunch'
import { transferProjectArgsFromUnknown } from './topo-profile-project-transfer-args'
import type { IpcHandleRegistrar } from '../lazy-ipc-handle-group'

export type RegisterTopoProfileHandlersOptions = {
  scheduleProfileRelaunch: (
    reason: ProfileRelaunchReason,
    sender: Electron.WebContents,
    notice?: ProfileReopenNotice
  ) => TopoProfileAppExit | Promise<TopoProfileAppExit>
  beforeProfileSwitch?: () => Promise<void>
  onBeforeRelaunch?: () => void | Promise<void>
  onRelaunchCommitted?: () => void
}

function findProjectsByPathArgsFromUnknown(args: unknown): FindTopoProfileProjectsByPathArgs {
  if (!args || typeof args !== 'object') {
    throw new Error('invalid_topo_profile_project_path')
  }
  const candidate = args as FindTopoProfileProjectsByPathArgs
  const path = typeof candidate.path === 'string' ? candidate.path.trim() : ''
  if (!path) {
    throw new Error('invalid_topo_profile_project_path')
  }
  let executionHostId: FindTopoProfileProjectsByPathArgs['executionHostId'] = null
  if (candidate.executionHostId !== null && candidate.executionHostId !== undefined) {
    if (typeof candidate.executionHostId !== 'string') {
      throw new Error('invalid_topo_profile_project_path')
    }
    executionHostId = normalizeExecutionHostId(candidate.executionHostId)
    if (!executionHostId) {
      throw new Error('invalid_topo_profile_project_path')
    }
  }
  return {
    path,
    connectionId:
      typeof candidate.connectionId === 'string' ? candidate.connectionId.trim() || null : null,
    executionHostId,
    excludeProfileId:
      typeof candidate.excludeProfileId === 'string'
        ? candidate.excludeProfileId.trim() || null
        : null
  }
}

function orgIdFromUnknown(args: unknown): string {
  if (!args || typeof args !== 'object') {
    throw new Error('invalid_topo_profile_org_selection')
  }
  const orgId = (args as SelectTopoProfileOrgArgs).orgId?.trim()
  if (!orgId) {
    throw new Error('invalid_topo_profile_org_selection')
  }
  return orgId
}

function signOutArgsFromUnknown(args: unknown): SignOutCurrentTopoProfileArgs | undefined {
  if (args === undefined) {
    return undefined
  }
  // A malformed account must not widen into signing out whoever is linked.
  if (
    typeof args !== 'object' ||
    args === null ||
    !('expectedUserId' in args) ||
    typeof args.expectedUserId !== 'string' ||
    !args.expectedUserId
  ) {
    throw new Error('invalid_topo_profile_sign_out')
  }
  return { expectedUserId: args.expectedUserId }
}

function createCloudLinkedProfileArgsFromUnknown(args: unknown): CreateCloudLinkedTopoProfileArgs {
  if (!args || typeof args !== 'object') {
    return {}
  }
  const candidate = args as CreateCloudLinkedTopoProfileArgs
  const orgId = typeof candidate.orgId === 'string' ? candidate.orgId.trim() : undefined
  const name = typeof candidate.name === 'string' ? candidate.name.trim() : undefined
  return {
    ...(orgId ? { orgId } : {}),
    ...(name ? { name } : {})
  }
}

async function runBeforeProfileRelaunch(
  options: RegisterTopoProfileHandlersOptions
): Promise<void> {
  try {
    // The active profile or its writer already changed before this hook.
    options.onRelaunchCommitted?.()
    await options.onBeforeRelaunch?.()
  } catch (error) {
    console.warn(
      '[topo-profiles] Pre-relaunch cleanup failed; continuing profile switch:',
      error instanceof Error ? error.name : typeof error
    )
  }
}

export function registerTopoProfileActionHandlers(
  store: Store,
  topoAccount: TopoAccountService,
  options: RegisterTopoProfileHandlersOptions,
  ipc: IpcHandleRegistrar
): void {
  const { scheduleProfileRelaunch } = options
  function initializeProfile(id: string): Promise<void> {
    const settings = store.getSettings()
    return initializeNewTopoProfileState(id, settings.telemetry, getProfileUserDataPath(), {
      ...settings,
      groupBy: store.getUI().groupBy
    })
  }

  ipc.handle(
    'topoProfiles:createLocal',
    async (_event, args?: CreateLocalTopoProfileArgs): Promise<CreateLocalTopoProfileResult> => {
      if (isSignInRequiredByManagedPolicy()) {
        throw new Error('local_profile_disabled_by_managed_policy')
      }
      return createLocalTopoProfile(args, getProfileUserDataPath(), initializeProfile)
    }
  )

  ipc.handle(
    'topoProfiles:switch',
    async (event, args: SwitchTopoProfileArgs): Promise<SwitchTopoProfileResult> => {
      const profileId = profileIdFromArgs(args)
      const current = getTopoProfileListState()
      if (profileId === current.activeProfileId) {
        return { status: 'already-active' }
      }
      if (isSignInRequiredByManagedPolicy()) {
        const target = current.profiles.find((profile) => profile.id === profileId)
        if (!target || target.kind === 'local' || !target.cloud) {
          throw new Error('local_profile_disabled_by_managed_policy')
        }
      }

      // Flush the source profile before switching the startup index; keep its writer alive through relaunch cleanup.
      await flushActiveProfileBeforeRelaunch(store)
      if (options.beforeProfileSwitch) {
        await options.beforeProfileSwitch()
      }
      setActiveTopoProfile(profileId)
      await runBeforeProfileRelaunch(options)

      const exit = scheduleProfileRelaunch('profile-switch', event.sender, 'profile-switched')
      return { status: typeof exit === 'string' ? exit : await exit }
    }
  )

  ipc.handle(
    'topoProfiles:transferProject',
    async (
      event,
      rawArgs: TransferTopoProfileProjectArgs
    ): Promise<TransferTopoProfileProjectResult> => {
      const args = transferProjectArgsFromUnknown(rawArgs)
      const current = getTopoProfileListState()
      if (args.targetProfileId === current.activeProfileId) {
        throw new Error('active_target_topo_profile_transfer_requires_relaunch')
      }
      if (args.mode === 'move' && args.sourceProfileId === current.activeProfileId) {
        // Finish transfer before relaunch side effects so validation failure cannot strand the app quitting.
        if (options.beforeProfileSwitch) {
          await options.beforeProfileSwitch()
        }
        const result = await transferActiveProfileProject(
          args,
          getProfileUserDataPath(),
          store,
          async () => {
            await runBeforeProfileRelaunch(options)
            const exit = scheduleProfileRelaunch('profile-transfer', event.sender)
            if (typeof exit !== 'string') {
              await exit
            }
          }
        )
        if (result.status === 'transferred') {
          await runBeforeProfileRelaunch(options)
          let appExit: TopoProfileAppExit
          try {
            setActiveTopoProfile(args.targetProfileId)
          } finally {
            // The source has already changed and its writer cannot resume.
            const exit = scheduleProfileRelaunch('profile-transfer', event.sender, 'project-moved')
            appExit = typeof exit === 'string' ? exit : await exit
          }
          return { ...result, appExit }
        }
        return result
      }
      if (args.sourceProfileId !== current.activeProfileId) {
        await store.flushPendingOrThrowAsync({ drainToStableGeneration: false })
        return transferTopoProfileProject(args, getProfileUserDataPath())
      }
      const maintenance = await flushActiveProfileBeforeFileMutation(store)
      try {
        return transferTopoProfileProject(args, getProfileUserDataPath())
      } finally {
        await maintenance.resume()
      }
    }
  )

  ipc.handle(
    'topoProfiles:findProjectProfiles',
    (_event, rawArgs: FindTopoProfileProjectsByPathArgs): FindTopoProfileProjectsByPathResult =>
      findTopoProfileProjectsByPath(
        findProjectsByPathArgsFromUnknown(rawArgs),
        getProfileUserDataPath()
      )
  )

  ipc.handle(
    'topoProfiles:createCloudLinked',
    async (
      _event,
      rawArgs?: CreateCloudLinkedTopoProfileArgs
    ): Promise<CreateCloudLinkedTopoProfileResult> =>
      topoAccount.createCloudLinked(
        createCloudLinkedProfileArgsFromUnknown(rawArgs),
        initializeProfile
      )
  )
}

export function registerTopoAccountActions(
  topoAccount: TopoAccountService,
  ipc: IpcHandleRegistrar
): void {
  ipc.handle('topoProfiles:connectCurrent', (): Promise<ConnectCurrentTopoProfileResult> =>
    topoAccount.connect()
  )

  ipc.handle('topoProfiles:cancelSignIn', (): void => cancelTopoCloudSignIn())

  ipc.handle('topoProfiles:refreshAuth', (): Promise<RefreshCurrentTopoProfileAuthResult> =>
    topoAccount.refreshAuth()
  )

  ipc.handle(
    'topoProfiles:signOutCurrent',
    async (_event, rawArgs?: unknown): Promise<SignOutCurrentTopoProfileResult> =>
      topoAccount.signOut(signOutArgsFromUnknown(rawArgs))
  )

  ipc.handle(
    'topoProfiles:selectOrg',
    async (_event, rawArgs: SelectTopoProfileOrgArgs): Promise<SelectTopoProfileOrgResult> =>
      topoAccount.selectOrg(orgIdFromUnknown(rawArgs))
  )

  ipc.handle(
    'topoProfiles:openCloudConsole',
    async (_event, rawArgs: unknown): Promise<TopoCloudConsoleOpenResult> => {
      const section =
        typeof rawArgs === 'object' && rawArgs !== null && 'section' in rawArgs
          ? rawArgs.section
          : undefined
      if (!isTopoCloudConsoleSection(section)) {
        return { status: 'failed', error: 'invalid_topo_cloud_console_section' }
      }
      return topoAccount.openConsole(section)
    }
  )
}
