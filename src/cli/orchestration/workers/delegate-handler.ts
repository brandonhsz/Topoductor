import type { CommandHandler } from '../../dispatch/dispatch'
import { getOptionalStringFlag } from '../../arguments/flags'
type RepoShowClient = {
  call(
    method: 'repo.show',
    params: { repo: string }
  ): Promise<{ result: { repo: { kind?: string } } }>
}
import { getCallerFolderWorkspaceKey } from '../../workspace-selection/caller-folder-workspace'
import { readInjectedAgentSessionId } from '../../../shared/agent-session/lifecycle/launch/agent-session-caller-env'
import { ORCHESTRATION_WORKER_LAUNCH_HANDLER } from './worker-launch-handler'

/**
 * Where delegated work runs when the caller names no --worktree: on a server, a new worktree of the
 * matching project nested under the caller's workspace (top-level when the caller has none); here,
 * a child of the caller's worktree, or the caller's own workspace for folder projects.
 */
export async function resolveDelegatePlacement(args: {
  on: string | undefined
  repo: string | undefined
  client: RepoShowClient
  env?: NodeJS.ProcessEnv
}): Promise<'new-top-level' | 'new-child' | 'current'> {
  const env = args.env ?? process.env
  if (args.on) {
    // Chat sessions and terminals carry no worktree env; the host resolves their workspace itself.
    const callerWorkspace =
      env.TOPO_WORKTREE_ID?.trim() ||
      getCallerFolderWorkspaceKey(env) ||
      readInjectedAgentSessionId(env) ||
      env.TOPO_TERMINAL_HANDLE?.trim()
    return callerWorkspace ? 'new-child' : 'new-top-level'
  }
  if (getCallerFolderWorkspaceKey(env)) {
    // A multi-repo folder workspace nests a child only in a repo the caller names.
    return args.repo ? 'new-child' : 'current'
  }
  const repoId = env.TOPO_WORKTREE_ID?.trim().split('::')[0]
  if (!repoId || args.repo) {
    return 'new-child'
  }
  try {
    const { result } = await args.client.call('repo.show', {
      repo: `id:${repoId}`
    })
    return result.repo.kind === 'folder' ? 'current' : 'new-child'
  } catch {
    // worker-start reports why the caller's workspace cannot take a child.
    return 'new-child'
  }
}

export const ORCHESTRATION_DELEGATE_HANDLER: Record<string, CommandHandler> = {
  'orchestration delegate': async (ctx) => {
    const flags = new Map(ctx.flags)
    if (!flags.has('worktree')) {
      flags.set(
        'worktree',
        await resolveDelegatePlacement({
          on: getOptionalStringFlag(flags, 'on'),
          repo: getOptionalStringFlag(flags, 'repo'),
          client: ctx.client
        })
      )
    }
    await ORCHESTRATION_WORKER_LAUNCH_HANDLER['orchestration worker-start']({ ...ctx, flags })
  }
}
