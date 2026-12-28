import { CODE_HANDOFF_METHODS } from '../../../../../shared/code-handoff/code-handoff-contract'
import {
  CodeHandoffBegin,
  CodeHandoffChunk,
  CodeHandoffCommit
} from '../../../../../shared/rpc-contract/source-control/code-handoff-params'
import { getRepoRoutingConnectionId } from '../../../../../shared/execution-host/execution-host'
import { isFolderRepo } from '../../../../../shared/repository/repo-kind'
import {
  beginReceivingCode,
  commitReceivedCode,
  receiveCodeChunk
} from '../../../../code-handoff/received-code'
import { getLocalProjectWorktreeGitOptions } from '../../../../workspaces/execution-host/project-runtime-git-options'
import { defineMethod } from '../../core'

export const CODE_HANDOFF_RPC_METHODS = [
  defineMethod({
    name: CODE_HANDOFF_METHODS.begin,
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'refused', teammate: 'refused' },
    params: CodeHandoffBegin,
    handler: async ({ repo: selector, candidates }, { runtime }) => {
      const repo = await runtime.showRepo(selector)
      if (isFolderRepo(repo) || getRepoRoutingConnectionId(repo)) {
        throw new Error(
          `code_handoff_unsupported: ${repo.displayName} is not a Git project on this host's own disk.`
        )
      }
      const { wslDistro } = getLocalProjectWorktreeGitOptions(
        runtime.parts.host.requireStore(),
        repo
      )
      return beginReceivingCode(
        { path: repo.path, ...(wslDistro ? { wslDistro } : {}) },
        candidates
      )
    }
  }),
  defineMethod({
    name: CODE_HANDOFF_METHODS.chunk,
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'refused', teammate: 'refused' },
    params: CodeHandoffChunk,
    handler: async ({ uploadId, offset, contentBase64 }) =>
      receiveCodeChunk(uploadId, offset, contentBase64)
  }),
  defineMethod({
    name: CODE_HANDOFF_METHODS.commit,
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'refused', teammate: 'refused' },
    params: CodeHandoffCommit,
    handler: async ({ uploadId, commit, label }) => commitReceivedCode(uploadId, commit, label)
  })
]
