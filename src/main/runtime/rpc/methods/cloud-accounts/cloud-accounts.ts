import { defineMethod } from '../../core'
import {
  CloudAccountAddParams,
  CloudAccountsOverviewParams,
  CloudIdParams,
  CloudProfileSaveParams,
  CloudProjectParams,
  CloudProjectPinParams,
  CloudProjectProviderParams,
  CloudRuleSaveParams,
  CloudTokenInspectParams
} from '../../../../../shared/rpc-contract/cloud-accounts-params'
import type {
  CloudAccount,
  CloudAccountsOverview,
  CloudProfile,
  CloudProjectView,
  CloudRule,
  CloudTokenInspection
} from '../../../../../shared/cloud-accounts/cloud-account-types'
import type { Repo } from '../../../../../shared/repository/repo-types'
import { isCloudAccountRepo } from '../../../../../shared/cloud-accounts/cloud-account-repo-scope'
import { getRepoIdFromWorktreeId } from '../../../../../shared/worktree/id'
import { getCloudAccountService } from '../../../../cloud-accounts/cloud-account-service-instance'
import {
  CloudAccountError,
  type CloudRepoRef
} from '../../../../cloud-accounts/cloud-account-service'
import type { TopoRuntimeService } from '../../../topo-runtime'
import { callerWorkspace } from '../harness/harness-caller-workspace'

/** Tokens live in this host's keychain, so only checkouts on this host have a cloud profile. */
function localRepoRef(repo: Repo | undefined): CloudRepoRef | null {
  if (!repo?.path || !isCloudAccountRepo(repo)) {
    return null
  }
  return { id: repo.id, displayName: repo.displayName, path: repo.path }
}

async function targetRepo(
  runtime: TopoRuntimeService,
  params: { repoId?: string; worktreeId?: string; sessionId?: string }
): Promise<CloudRepoRef> {
  const workspace = params.repoId ? null : await callerWorkspace(runtime, params)
  const repoId = params.repoId ?? (workspace ? getRepoIdFromWorktreeId(workspace) : null)
  if (!repoId) {
    throw new CloudAccountError(
      'invalid_argument',
      'Name a project, or run this inside a Topo workspace terminal.'
    )
  }
  const repo = localRepoRef(
    runtime.parts.host
      .requireStore()
      .getRepos()
      .find((entry) => entry.id === repoId)
  )
  if (!repo) {
    throw new CloudAccountError('not_found', 'Cloud accounts apply to projects on this computer.')
  }
  return repo
}

function localRepos(runtime: TopoRuntimeService): CloudRepoRef[] {
  return runtime.parts.host
    .requireStore()
    .getRepos()
    .map(localRepoRef)
    .filter((repo): repo is CloudRepoRef => repo !== null)
}

export const CLOUD_ACCOUNT_METHODS = [
  defineMethod({
    name: 'cloudAccounts.overview',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'refused', teammate: 'refused' },
    params: CloudAccountsOverviewParams,
    handler: (_params, { runtime }): Promise<CloudAccountsOverview> =>
      getCloudAccountService().overview(localRepos(runtime))
  }),
  defineMethod({
    name: 'cloudAccounts.profile.save',
    permission: 'accounts-admin',
    share: 'not-shared',
    callers: { phone: 'refused', teammate: 'refused' },
    params: CloudProfileSaveParams,
    handler: (params): Promise<CloudProfile> => getCloudAccountService().saveProfile(params)
  }),
  defineMethod({
    name: 'cloudAccounts.profile.remove',
    permission: 'accounts-admin',
    share: 'not-shared',
    callers: { phone: 'refused', teammate: 'refused' },
    params: CloudIdParams,
    handler: async (params): Promise<{ removed: string }> => {
      await getCloudAccountService().removeProfile(params.id)
      return { removed: params.id }
    }
  }),
  defineMethod({
    name: 'cloudAccounts.token.inspect',
    permission: 'accounts-admin',
    share: 'not-shared',
    callers: { phone: 'refused', teammate: 'refused' },
    params: CloudTokenInspectParams,
    handler: (params): Promise<CloudTokenInspection> =>
      getCloudAccountService().inspect(params.provider, params.token)
  }),
  defineMethod({
    name: 'cloudAccounts.account.add',
    permission: 'accounts-admin',
    share: 'not-shared',
    callers: { phone: 'refused', teammate: 'refused' },
    params: CloudAccountAddParams,
    handler: (params): Promise<CloudAccount> => getCloudAccountService().addAccount(params)
  }),
  defineMethod({
    name: 'cloudAccounts.account.remove',
    permission: 'accounts-admin',
    share: 'not-shared',
    callers: { phone: 'refused', teammate: 'refused' },
    params: CloudIdParams,
    handler: async (params): Promise<{ removed: string }> => {
      await getCloudAccountService().removeAccount(params.id)
      return { removed: params.id }
    }
  }),
  defineMethod({
    name: 'cloudAccounts.account.test',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'refused', teammate: 'refused' },
    params: CloudIdParams,
    handler: (params): Promise<CloudAccount> => getCloudAccountService().testAccount(params.id)
  }),
  defineMethod({
    name: 'cloudAccounts.rule.save',
    permission: 'accounts-admin',
    share: 'not-shared',
    callers: { phone: 'refused', teammate: 'refused' },
    params: CloudRuleSaveParams,
    handler: (params): Promise<CloudRule> => getCloudAccountService().saveRule(params)
  }),
  defineMethod({
    name: 'cloudAccounts.rule.remove',
    permission: 'accounts-admin',
    share: 'not-shared',
    callers: { phone: 'refused', teammate: 'refused' },
    params: CloudIdParams,
    handler: async (params): Promise<{ removed: string }> => {
      await getCloudAccountService().removeRule(params.id)
      return { removed: params.id }
    }
  }),
  defineMethod({
    name: 'cloudAccounts.project.get',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'refused', teammate: 'refused' },
    params: CloudProjectParams,
    handler: async (params, { runtime }): Promise<CloudProjectView> =>
      getCloudAccountService().projectView(await targetRepo(runtime, params))
  }),
  defineMethod({
    name: 'cloudAccounts.project.pin',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'refused', teammate: 'refused' },
    params: CloudProjectPinParams,
    handler: async (params, { runtime }): Promise<CloudProjectView> => {
      const repo = await targetRepo(runtime, params)
      const service = getCloudAccountService()
      await service.pinProject(repo.id, params.profile)
      return service.projectView(repo)
    }
  }),
  defineMethod({
    name: 'cloudAccounts.project.provider',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'refused', teammate: 'refused' },
    params: CloudProjectProviderParams,
    handler: async (params, { runtime }): Promise<CloudProjectView> => {
      const repo = await targetRepo(runtime, params)
      const service = getCloudAccountService()
      await service.setProjectProvider(repo.id, params.provider, params.profileId)
      return service.projectView(repo)
    }
  })
]
