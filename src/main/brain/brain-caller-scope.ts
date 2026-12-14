import { BRAIN_GLOBAL_SCOPE, type BrainCallerScopes } from '../../shared/brain/brain-types'
import type { Repo } from '../../shared/repository/repo-types'
import { parseWorkspaceKey } from '../../shared/workspace/identity/workspace-scope'
import { splitWorktreeId } from '../../shared/worktree/id'

/** A repo with a network remote is the same scope on every host; anything else stays on this host. */
export function brainCallerScopes(
  workspaceId: string | null,
  repoById: (repoId: string) => Pick<Repo, 'gitRemoteIdentity'> | undefined
): BrainCallerScopes {
  if (!workspaceId) {
    return { scopes: [BRAIN_GLOBAL_SCOPE], writeScope: BRAIN_GLOBAL_SCOPE }
  }
  const here = hereScope(workspaceId, repoById)
  return { scopes: [BRAIN_GLOBAL_SCOPE, here], writeScope: here }
}

function hereScope(
  workspaceId: string,
  repoById: (repoId: string) => Pick<Repo, 'gitRemoteIdentity'> | undefined
): string {
  if (parseWorkspaceKey(workspaceId)?.type === 'folder') {
    return `workspace:${workspaceId}`
  }
  const repoId = splitWorktreeId(workspaceId)?.repoId
  const remote = repoId ? repoById(repoId)?.gitRemoteIdentity?.canonicalKey : undefined
  if (remote) {
    return `repo:${remote}`
  }
  return `workspace:${repoId || workspaceId}`
}
