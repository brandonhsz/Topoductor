import type { CommandHandler } from '../../dispatch'
import { getOptionalStringFlag } from '../../flags'
type RepoShowClient = {
  call(
    method: 'repo.show',
    params: { repo: string }
  ): Promise<{ result: { repo: { kind?: string } } }>
}
import { getCallerFolderWorkspaceKey } from '../../caller-folder-workspace'
import { ORCHESTRATION_WORKER_LAUNCH_HANDLER } from './worker-launch-handler'

/**
 * Where delegated work runs when the caller names no --worktree: its own new top-level worktree on
 * a server (in the project matching the caller's), a child of the caller's worktree here, and the
 * caller's own workspace for folder projects, which have no worktrees to create.
 */
export async function resolveDelegatePlacement(args: {
  on: string | undefined
  repo: string | undefined
  client: RepoShowClient
  env?: NodeJS.ProcessEnv
}): Promise<'new-top-level' | 'new-child' | 'current'> {
  if (args.on) {
    return 'new-top-level'
  }
  const env = args.env ?? process.env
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
