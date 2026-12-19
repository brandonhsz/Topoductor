// The paired computer's gh lists repos to clone, so the phone needs no GitHub sign-in of its own.
import * as z from 'zod'
import type { GitHubCloneableRepository } from '../../../src/shared/github/repositories/github-cloneable-repository'
import type { RpcClient } from '../transport/rpc/rpc-client-contract'
import { bindDeferredRpcOperation, defineRpcOperation } from '../transport/rpc/rpc-operation'
import { rpcResultVariant } from '../transport/rpc/rpc-operation-result-reader'

const LIST_TIMEOUT_MS = 30_000

const cloneableRepository = z.looseObject({
  fullName: z.string(),
  description: z.string().nullable(),
  isPrivate: z.boolean(),
  isFork: z.boolean(),
  pushedAt: z.string().nullable(),
  cloneUrl: z.string()
})

const listing = z.union([
  z.looseObject({ ok: z.literal(true), repositories: z.array(cloneableRepository) }),
  z.looseObject({ ok: z.literal(false) })
])

const repoListGitHubReposRead = bindDeferredRpcOperation(
  defineRpcOperation({
    name: 'repo.list-github-repos',
    method: 'repo.listGitHubRepos',
    acceptance: 'require-result-or-throw-message',
    barrier: 'after-caller-barrier',
    read: rpcResultVariant('github-repos', listing)
  })
)

/** Null when the computer's gh can't list (signed out, offline, rate-limited). */
export async function listHostGitHubRepos(
  client: RpcClient,
  query: string
): Promise<GitHubCloneableRepository[] | null> {
  const reply = repoListGitHubReposRead.interpret(
    await repoListGitHubReposRead.request(client, query ? { query } : {}, {
      timeoutMs: LIST_TIMEOUT_MS
    })
  )
  return reply.ok ? reply.repositories : null
}
