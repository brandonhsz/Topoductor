import { OrchestrationError } from '../orchestration-error'
import {
  readServerRepos,
  selectMatchingServerRepo,
  type RepoIdentity
} from '../../../../shared/repository/server-repo-match'
import { isFolderRepo } from '../../../../shared/repository/repo-kind'
import { parseWorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'
import { resolveDispatchCallerWorktreeId } from '../../rpc/methods/orchestration/orchestration-caller-workspace'
import type { TopoRuntimeService } from '../../topo-runtime'
import type { OrchestrationEntryCaller } from '../addressing/orchestration-caller-identity'
import type { WorkerStartInput } from '../../rpc/methods/orchestration/worker/start/worker-start-input'
import { resolveFederatedWorkerStartBudgets } from '../../rpc/methods/orchestration/worker/start/launch/worker-start-budgets'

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
  const server = await runtime.parts.orchestration.resolveOrchestrationWorkerServer(params.on)
  const callerWorktreeId = await resolveDispatchCallerWorktreeId(
    runtime,
    params.from,
    callerSession
  )
  const repo = await resolveCallerRepoOnServer({
    callerWorktreeId,
    readCallerRepo: async () => {
      const worktree = await runtime.parts.catalog.showManagedWorktree(`id:${callerWorktreeId}`)
      return runtime.showRepo(`id:${worktree.repoId}`)
    },
    serverName: server.name,
    listServerRepos: () =>
      runtime.parts.orchestration.callOrchestrationWorkerServer(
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
