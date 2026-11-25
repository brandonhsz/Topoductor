import type { TopoRuntimeService } from '../../../../topo-runtime'
import type { OrchestrationSessionCaller } from '../../../../orchestration/addressing/orchestration-caller-identity'
import { OrchestrationError } from '../../../../orchestration/orchestration-error'
import type { Repo } from '../../../../../../shared/repo-types'
import { isFolderRepo } from '../../../../../../shared/repo-kind'
import { parseWorkspaceKey } from '../../../../../../shared/workspace-scope'
import { resolveDispatchCallerWorktreeId } from '../orchestration-caller-workspace'
import type { OrchestrationWorkerServer } from '../../../../orchestration/federation/environment-transport'
import type { FederatedWorkerStartRequest } from './federated-worker-start-request'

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
  runtime: Pick<
    TopoRuntimeService,
    'showTerminal' | 'getOrchestrationDispatchAuthority' | 'showManagedWorktree' | 'showRepo'
  >
  from: string
  callerSession: OrchestrationSessionCaller | undefined
  serverName: string
  listServerRepos: () => Promise<unknown>
}): Promise<string> {
  const callerId = await resolveDispatchCallerWorktreeId(
    args.runtime,
    args.from,
    args.callerSession
  )
  if (parseWorkspaceKey(callerId)?.type === 'folder') {
    throw new OrchestrationError(
      'invalid_argument',
      `This folder workspace spans several projects, so name the one to use on ${args.serverName} with --repo.`
    )
  }
  const callerWorktree = await args.runtime.showManagedWorktree(`id:${callerId}`)
  const callerRepo = (await args.runtime.showRepo(`id:${callerWorktree.repoId}`)) as RepoIdentity
  const listed = (await args.listServerRepos()) as { repos?: RepoIdentity[] } | null
  const serverRepos = listed?.repos ?? []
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

/** The `--repo` a remote new worktree is created in: the explicit one, else the caller's match. */
export async function resolveFederatedWorkerRepo(
  { params, runtime, callerSession }: FederatedWorkerStartRequest,
  server: OrchestrationWorkerServer,
  timeoutMs: number
): Promise<string> {
  return (
    params.repo ??
    resolveCallerRepoOnServer({
      runtime,
      from: params.from,
      callerSession,
      serverName: server.name,
      listServerRepos: () =>
        runtime.callOrchestrationWorkerServer(
          server.environmentId,
          'repo.list',
          {},
          timeoutMs,
          undefined,
          { expectedEnvironmentPairingRevision: server.pairingRevision }
        )
    })
  )
}
