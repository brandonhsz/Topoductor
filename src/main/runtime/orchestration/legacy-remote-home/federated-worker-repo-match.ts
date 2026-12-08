import { OrchestrationError } from '../orchestration-error'
import type { Repo } from '../../../../shared/repository/repo-types'
import { isFolderRepo } from '../../../../shared/repository/repo-kind'
import { parseWorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'
import { resolveDispatchCallerWorktreeId } from '../../rpc/methods/orchestration/orchestration-caller-workspace'
import type { TopoRuntimeService } from '../../topo-runtime'
import type { OrchestrationEntryCaller } from '../addressing/orchestration-caller-identity'
import type { WorkerStartInput } from '../../rpc/methods/orchestration/worker/start/worker-start-input'
import { resolveFederatedWorkerStartBudgets } from '../../rpc/methods/orchestration/worker/start/launch/worker-start-budgets'

type RepoIdentity = Pick<Repo, 'id' | 'path' | 'displayName' | 'kind' | 'gitRemoteIdentity'>

function pathBasename(path: string): string {
  return (
    path
      .replace(/[\\/]+$/, '')
      .split(/[\\/]/)
      .pop()
      ?.toLowerCase() ?? ''
  )
}

/** Same remote first, then same project name, then same folder name; only a unique match counts. */
export function selectMatchingServerRepo(
  caller: RepoIdentity,
  serverRepos: readonly RepoIdentity[]
): { repo: RepoIdentity } | { candidates: RepoIdentity[] } {
  const remoteKey = caller.gitRemoteIdentity?.canonicalKey.trim().toLowerCase()
  const name = caller.displayName.trim().toLowerCase()
  const folder = pathBasename(caller.path)
  const rules: ((repo: RepoIdentity) => boolean)[] = [
    (repo) =>
      !!remoteKey && repo.gitRemoteIdentity?.canonicalKey.trim().toLowerCase() === remoteKey,
    (repo) => !!name && repo.displayName.trim().toLowerCase() === name,
    (repo) => !!folder && pathBasename(repo.path) === folder
  ]
  for (const rule of rules) {
    const matches = serverRepos.filter(rule)
    if (matches.length === 1) {
      return { repo: matches[0] }
    }
    if (matches.length > 1) {
      return { candidates: matches }
    }
  }
  return { candidates: [...serverRepos] }
}

function isRepoIdentity(value: unknown): value is RepoIdentity {
  return (
    typeof value === 'object' &&
    value !== null &&
    'id' in value &&
    typeof value.id === 'string' &&
    'path' in value &&
    typeof value.path === 'string' &&
    'displayName' in value &&
    typeof value.displayName === 'string'
  )
}

/** A server's `repo.list` reply, keeping only well-formed rows. */
function readServerRepos(reply: unknown): RepoIdentity[] {
  if (typeof reply !== 'object' || reply === null || !('repos' in reply)) {
    return []
  }
  return Array.isArray(reply.repos) ? reply.repos.filter(isRepoIdentity) : []
}

function repoChoices(repos: readonly RepoIdentity[]): string {
  return repos.length === 0
    ? 'it has no projects'
    : `pass one of: ${repos.map((repo) => `--repo id:${repo.id} (${repo.displayName})`).join(', ')}`
}

/**
 * `--on <server>` without `--repo`: the project on that server that matches the caller's own,
 * as `id:<repoId>`. Refuses rather than guesses when the match is missing or ambiguous.
 */
export async function resolveCallerRepoOnServer(args: {
  callerWorktreeId: string
  readCallerRepo: () => Promise<RepoIdentity>
  serverName: string
  listServerRepos: () => Promise<unknown>
}): Promise<string> {
  if (parseWorkspaceKey(args.callerWorktreeId)?.type === 'folder') {
    throw new OrchestrationError(
      'invalid_argument',
      `This folder workspace spans several projects, so name the one to use on ${args.serverName} with --repo.`
    )
  }
  const callerRepo = await args.readCallerRepo()
  const serverRepos = readServerRepos(await args.listServerRepos())
  const selected = selectMatchingServerRepo(callerRepo, serverRepos)
  if (!('repo' in selected)) {
    throw new OrchestrationError(
      'invalid_argument',
      `No single project on ${args.serverName} matches ${callerRepo.displayName}; ${repoChoices(selected.candidates)}. No effects were applied.`,
      { effectsApplied: false }
    )
  }
  if (isFolderRepo(selected.repo)) {
    throw new OrchestrationError(
      'invalid_argument',
      `${selected.repo.displayName} on ${args.serverName} is a folder project, which has no worktrees to create; pass --worktree with an exact workspace selector on ${args.serverName}. No effects were applied.`,
      { effectsApplied: false }
    )
  }
  return `id:${selected.repo.id}`
}

/** A remote new worktree's `--repo`: the explicit one, else the project matching the caller's. */
export async function withCallerRepoOnServer(
  params: WorkerStartInput,
  runtime: TopoRuntimeService,
  callerSession: OrchestrationEntryCaller | undefined
): Promise<WorkerStartInput> {
  const createsWorktree = params.worktree === 'new-child' || params.worktree === 'new-top-level'
  if (params.repo || !params.on || !createsWorktree) {
    return params
  }
  const server = await runtime.resolveOrchestrationWorkerServer(params.on)
  const callerWorktreeId = await resolveDispatchCallerWorktreeId(
    runtime,
    params.from,
    callerSession
  )
  const repo = await resolveCallerRepoOnServer({
    callerWorktreeId,
    readCallerRepo: async () => {
      const worktree = await runtime.showManagedWorktree(`id:${callerWorktreeId}`)
      return runtime.showRepo(`id:${worktree.repoId}`)
    },
    serverName: server.name,
    listServerRepos: () =>
      runtime.callOrchestrationWorkerServer(
        server.environmentId,
        'repo.list',
        {},
        resolveFederatedWorkerStartBudgets(params.timeoutMs).preflightTimeoutMs,
        undefined,
        { expectedEnvironmentPairingRevision: server.pairingRevision }
      )
  })
  return { ...params, repo }
}
