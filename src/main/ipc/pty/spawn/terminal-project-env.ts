import { getRepoIdFromWorktreeId, splitWorktreeId } from '../../../../shared/worktree/id'
import { isCloudAccountRepo } from '../../../../shared/cloud-accounts/cloud-account-repo-scope'
import { getCloudAccountService } from '../../../cloud-accounts/cloud-account-service-instance'
import type { Store } from '../../../persistence/loading-store/store'
import {
  mergeProjectEnvDefaults,
  resolveProjectRuntimeContext
} from '../../../runtime/project-context/project-runtime-context-resolver'

function hasProjectSecretStoreMethods(
  store: unknown
): store is Pick<Store, 'getRepo' | 'getProjects' | 'getProjectHostSetups'> {
  return (
    Boolean(store) &&
    typeof store === 'object' &&
    store !== null &&
    'getRepo' in store &&
    typeof store.getRepo === 'function' &&
    'getProjects' in store &&
    typeof store.getProjects === 'function' &&
    'getProjectHostSetups' in store &&
    typeof store.getProjectHostSetups === 'function'
  )
}

export async function injectTerminalProjectEnv(args: {
  store: unknown
  worktreeId: string | undefined
  spawnOptions: { env?: Record<string, string> }
  env: Record<string, string> | undefined
}): Promise<void> {
  if (!args.worktreeId || !hasProjectSecretStoreMethods(args.store)) {
    return
  }
  const repoId = getRepoIdFromWorktreeId(args.worktreeId)
  const [cloudEnv, { env: projectEnv }] = await Promise.all([
    resolveCloudAccountEnv(args.store, repoId, args.worktreeId),
    resolveProjectRuntimeContext({
      store: args.store,
      repoId,
      principal: { kind: 'user-terminal' },
      stage: 'runtime',
      timeoutMs: 3_500
    })
  ])
  // Project secrets the user declared by name beat the cloud profile's defaults.
  mergeProjectEnvDefaults({ ...cloudEnv, ...projectEnv }, args.spawnOptions, args.env)
}

const CLOUD_ENV_BUDGET_MS = 1_500

/** The cloud profile's tokens for this project; a slow keychain never holds a terminal back. */
async function resolveCloudAccountEnv(
  store: Pick<Store, 'getRepo'>,
  repoId: string,
  worktreeId: string
): Promise<Record<string, string>> {
  const repo = store.getRepo(repoId)
  if (!repo?.path || !isCloudAccountRepo(repo)) {
    return {}
  }
  const folder = splitWorktreeId(worktreeId)?.worktreePath || repo.path
  let timer: NodeJS.Timeout | undefined
  try {
    return await Promise.race([
      getCloudAccountService().terminalEnv(
        { id: repo.id, displayName: repo.displayName, path: repo.path },
        folder
      ),
      new Promise<Record<string, string>>((resolve) => {
        timer = setTimeout(() => resolve({}), CLOUD_ENV_BUDGET_MS)
        timer.unref?.()
      })
    ])
  } catch (error) {
    console.warn('[cloud-accounts] terminal env skipped', {
      error: error instanceof Error ? error.message : String(error)
    })
    return {}
  } finally {
    clearTimeout(timer)
  }
}
