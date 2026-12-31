import { readEnvironmentVariable } from '#shared/shell/launch/environment-overlay'
import { addWslEnvKeys, WSLENV_EXCLUDED_KEYS } from '../../../../shared/shell/wsl/wsl-env'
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

// An unchecked name could carry WSLENV syntax, and a pane's own value may be host-only.
function isForwardableWslEnvKey(
  key: string,
  requestedEnv: Readonly<Record<string, string>>,
  env: Readonly<Record<string, string>>
): boolean {
  return /^[A-Za-z_][A-Za-z0-9_]*$/.test(key) && env[key] === requestedEnv[key]
}

/** wsl.exe imports only the variables WSLENV names. */
function forwardProjectEnvToWsl(
  projectEnv: Record<string, string>,
  env: Record<string, string> | undefined
): void {
  if (!env) {
    return
  }
  const keys = Object.keys(projectEnv).filter(
    (key) => key.toUpperCase() !== 'WSLENV' && isForwardableWslEnvKey(key, projectEnv, env)
  )
  if (keys.length > 0) {
    addWslEnvKeys(env, keys)
  }
}

/** Lists allowed launch-request variables in WSLENV with /u so WSL does not pass them back to Windows. */
export function forwardLaunchEnvToWsl(
  requestedEnv: Readonly<Record<string, string>>,
  env: Record<string, string>,
  launch?: {
    agent?: string
    agentEnv?: Readonly<Record<string, string>>
  }
): void {
  const claudeAgentEnv =
    launch?.agent === 'claude' || launch?.agent === 'claude-agent-teams'
      ? launch.agentEnv
      : undefined
  const keys = Object.keys(requestedEnv)
    .filter((key) => {
      const upper = key.toUpperCase()
      if (
        WSLENV_EXCLUDED_KEYS.has(upper) ||
        upper.startsWith('TOPO_') ||
        !isForwardableWslEnvKey(key, requestedEnv, env)
      ) {
        return false
      }
      // Topo's updater override would also stop Claude plugin updates in WSL; forward only the user's own value.
      if (claudeAgentEnv && upper === 'DISABLE_AUTOUPDATER') {
        return readEnvironmentVariable(claudeAgentEnv, key) === env[key]
      }
      return true
    })
    .map((key) => `${key}/u`)
  if (keys.length > 0) {
    addWslEnvKeys(env, keys)
  }
}

export async function resolveTerminalProjectEnv(
  store: unknown,
  worktreeId: string | undefined
): Promise<Record<string, string>> {
  if (!worktreeId || !hasProjectSecretStoreMethods(store)) {
    return {}
  }
  const repoId = getRepoIdFromWorktreeId(worktreeId)
  const [cloudEnv, { env: projectEnv }] = await Promise.all([
    resolveCloudAccountEnv(store, repoId, worktreeId),
    resolveProjectRuntimeContext({
      store,
      repoId,
      principal: { kind: 'user-terminal' },
      stage: 'runtime',
      timeoutMs: 3_500
    })
  ])
  // Project secrets the user declared by name beat the cloud profile's defaults.
  return { ...cloudEnv, ...projectEnv }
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

/** Adds the project's own variables, which never replace ones the launch already set. */
export function injectTerminalProjectEnv(
  projectEnv: Record<string, string>,
  spawnOptions: { env?: Record<string, string> },
  env: Record<string, string>
): void {
  mergeProjectEnvDefaults(projectEnv, spawnOptions, env)
  if (process.platform === 'win32') {
    forwardProjectEnvToWsl(projectEnv, spawnOptions.env)
    forwardProjectEnvToWsl(projectEnv, env)
  }
}
