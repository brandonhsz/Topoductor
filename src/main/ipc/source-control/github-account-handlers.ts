import { registerIpcHandlers, type IpcHandleRegistrar } from '../lazy-ipc-group'
import type { GitHubAccountChannel } from '../../../shared/github/github-ipc-channels'
import { appStarSourceSchema } from '../../../shared/github/repositories/gh-star-source'
import { resolveGhAccountRequiredHost } from '../../github/accounts/account-binding-required-host'
import { diagnoseGhAuth } from '../../github/accounts/auth-diagnose'
import { checkTopoStarred, starTopo } from '../../github/client/fetch/topo-star'
import { getAuthenticatedViewer } from '../../github/client/fetch/authenticated-viewer'
import { listCloneableRepositories } from '../../github/client/list/cloneable-repositories'
import type { GitHubCloneableRepositoryQuery } from '../../../shared/github/repositories/github-cloneable-repository'
import {
  listGhAccountBindingInventory,
  validateGhAccountBinding
} from '../../github/accounts/gh-account-binding-inventory'
import { getRateLimit } from '../../github/api/rate-limit'
import type { Store } from '../../persistence/loading-store/store'
import { getCohortAtEmit } from '../../telemetry/cohort-classifier'
import { track } from '../../telemetry/client'
import {
  assertRegisteredGitHubRepo,
  getGitHubLocalGitOptionArgs
} from '../../github/repositories/github-repo-routing'

export function registerGitHubAccountHandlers(
  store: Store,
  ipc: IpcHandleRegistrar<GitHubAccountChannel>
): void {
  registerIpcHandlers(ipc, {
    'gh:viewer': () => getAuthenticatedViewer(),
    'gh:listCloneableRepos': (_event, args?: GitHubCloneableRepositoryQuery) =>
      listCloneableRepositories(args),
    'gh:checkTopoStarred': () => checkTopoStarred(),
    'gh:starTopo': async (_event, source: unknown) => {
      const sourceParse = appStarSourceSchema.safeParse(source)
      const starred = await starTopo()
      if (starred && sourceParse.success) {
        track('app_starred_topo', {
          source: sourceParse.data,
          ...getCohortAtEmit()
        })
      }
      return starred
    },
    'gh:rateLimit': (_event, args?: { force?: boolean }) =>
      getRateLimit(args?.force ? { force: true } : undefined),
    'gh:diagnoseAuth': (_event, args?: { host?: string }) => diagnoseGhAuth(args?.host),
    'gh:listBindableAccounts': async (
      _event,
      args: { repoPath: string; repoId?: string; refreshCapability?: boolean }
    ) => {
      const repo = assertRegisteredGitHubRepo(args, store)
      const localGitOptions = getGitHubLocalGitOptionArgs(store, repo)[0] ?? {}
      const requiredHost = await resolveGhAccountRequiredHost(repo, localGitOptions)
      return listGhAccountBindingInventory(localGitOptions, {
        refreshCapability: args.refreshCapability === true,
        ...(requiredHost ? { requiredHost } : {})
      })
    },
    'gh:validateAccountBinding': async (
      _event,
      args: { repoPath: string; repoId?: string; host: string; user: string }
    ) => {
      const repo = assertRegisteredGitHubRepo(args, store)
      const localGitOptions = getGitHubLocalGitOptionArgs(store, repo)[0] ?? {}
      const requiredHost = await resolveGhAccountRequiredHost(repo, localGitOptions)
      return validateGhAccountBinding(
        { host: args.host, user: args.user },
        localGitOptions,
        requiredHost ? { requiredHost } : {}
      )
    }
  })
}
