import { describe, expect, it } from 'vitest'
import { composeWorktreeId } from '../../../../shared/worktree/id'
import { withTeammateLists } from '../../../bots/team-share/teammate-workspace-lists'
import type { RpcContext, RpcMethod } from '../core'

const inA = composeWorktreeId('repo-a', '/src/a')
const inB = composeWorktreeId('repo-b', '/src/b')

function contextFor(repoIds?: readonly string[]): RpcContext {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the lists read only callerScope and listVisibleRepos.
  return {
    callerScope: {
      kind: 'runtime-paired',
      grants: [],
      browser: true,
      ...(repoIds ? { repoView: { repoIds } } : {})
    },
    runtime: {
      parts: {
        catalog: {
          listVisibleRepos: () => [
            { id: 'repo-a', projectGroupId: 'g-a' },
            { id: 'repo-b', projectGroupId: 'g-b' }
          ]
        }
      },
      listVisibleFolderWorkspaces: () => []
    }
  } as unknown as RpcContext
}

function listing(name: string, result: unknown): RpcMethod {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: a unary method stub; the wrapper reads name and handler.
  return {
    name,
    permission: 'workspace',
    share: 'not-shared',
    handler: async () => result
  } as unknown as RpcMethod
}

describe('a paired browser’s repo view', () => {
  it('lists only the chosen repos’ worktrees and groups, and no folder workspaces', async () => {
    const context = contextFor(['repo-a'])
    const worktrees = withTeammateLists(
      listing('worktree.list', { worktrees: [{ id: inA }, { id: inB }] })
    )
    expect(await worktrees.handler({}, context)).toEqual({ worktrees: [{ id: inA }] })
    const terminals = withTeammateLists(
      listing('terminal.list', {
        terminals: [{ worktreeId: inA }, { worktreeId: inB }],
        totalCount: 2
      })
    )
    expect(await terminals.handler({}, context)).toEqual({
      terminals: [{ worktreeId: inA }],
      totalCount: 1
    })
    const folders = withTeammateLists(
      listing('folderWorkspace.list', { folderWorkspaces: [{ id: 'f-1' }] })
    )
    expect(await folders.handler({}, context)).toEqual({ folderWorkspaces: [] })
    const groups = withTeammateLists(
      listing('projectGroup.list', { groups: [{ id: 'g-a' }, { id: 'g-b' }] })
    )
    expect(await groups.handler({}, context)).toEqual({ groups: [{ id: 'g-a' }] })
  })
})
