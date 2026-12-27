import {
  CODE_HANDOFF_RUNTIME_CAPABILITY,
  type CodeHandoffReceived
} from '../../shared/code-handoff/code-handoff-contract'
import type { RuntimeStatus } from '../../shared/remote-runtime/session-graph/runtime-session-contracts'
import {
  readServerRepos,
  selectMatchingServerRepo,
  type RepoIdentity
} from '../../shared/repository/server-repo-match'
import { getOptionalStringFlag, getRequiredStringFlag } from '../arguments/flags'
import { quoteCliCommandArgument } from '../arguments/shell-command-quote'
import type { CommandHandler } from '../dispatch/dispatch'
import { printResult } from '../output/command-result-output'
import { RuntimeClient } from '../runtime/client'
import { RuntimeClientError } from '../runtime/connection/types'
import { localSuccess } from '../output/local-success'
import { resolveCurrentWorktreeSelector } from '../workspace-selection/workspace-selector'
import { sendSnapshot } from '../../shared/code-handoff/code-send'
import { CodeSnapshotError, snapshotWorktree } from '../../shared/code-handoff/worktree-snapshot'

type SentCode = CodeHandoffReceived & {
  server: string
  repo: string
  branch: string
  uncommitted: string[]
  sentBytes: number
}

function asClientError(error: unknown): never {
  throw error instanceof CodeSnapshotError
    ? new RuntimeClientError(error.code, error.message)
    : error
}

async function assertServerReceivesCode(server: RuntimeClient, name: string): Promise<void> {
  const { capabilities } = (await server.call<RuntimeStatus>('status.get')).result
  if (!capabilities?.includes(CODE_HANDOFF_RUNTIME_CAPABILITY)) {
    throw new RuntimeClientError(
      'incompatible_runtime',
      `Topo on ${name} is too old to receive code. Nothing was sent.`,
      {
        nextSteps: [
          `Update Topo on ${name}, or push the branch and start the worker with --base-branch origin/<branch>.`
        ]
      }
    )
  }
}

/** The project on the server matching the caller's own, by the same rule as `worker-start --on`. */
async function resolveServerRepo(
  local: RuntimeClient,
  server: RuntimeClient,
  serverName: string,
  cwd: string
): Promise<string> {
  const worktree = await resolveCurrentWorktreeSelector(cwd, local)
  const shown = await local.call<{ worktree: { repoId: string } }>('worktree.show', { worktree })
  const caller = await local.call<{ repo: RepoIdentity }>('repo.show', {
    repo: `id:${shown.result.worktree.repoId}`
  })
  const repos = readServerRepos((await server.call<unknown>('repo.list')).result)
  const selected = selectMatchingServerRepo(caller.result.repo, repos)
  if ('repo' in selected) {
    return `id:${selected.repo.id}`
  }
  const choices = selected.candidates.map((repo) => `--repo id:${repo.id} (${repo.displayName})`)
  throw new RuntimeClientError(
    'invalid_argument',
    `No single project on ${serverName} matches ${caller.result.repo.displayName}. Nothing was sent.`,
    {
      nextSteps: [
        choices.length > 0
          ? `Pass one of: ${choices.join(', ')}.`
          : `Add the project to Topo on ${serverName} first.`
      ]
    }
  )
}

function formatSentCode(sent: SentCode): string {
  const uncommitted = sent.uncommitted.length
  return [
    `Sent ${sent.branch} to ${sent.server}${uncommitted > 0 ? `, with ${uncommitted} uncommitted file${uncommitted === 1 ? '' : 's'}` : ''}.`,
    `Start work from it there with: --on ${quoteCliCommandArgument(sent.server)} --worktree new-child --repo ${sent.repo} --base-branch ${sent.commit}`
  ].join('\n')
}

export const SEND_CODE_HANDLERS: Record<string, CommandHandler> = {
  'host send-code': async ({ flags, client, cwd, json }) => {
    const to = getRequiredStringFlag(flags, 'to')
    const local = new RuntimeClient(client.userDataPath, undefined, null, null)
    const server = new RuntimeClient(client.userDataPath, undefined, null, to)
    await assertServerReceivesCode(server, to)
    const repo =
      getOptionalStringFlag(flags, 'repo') ?? (await resolveServerRepo(local, server, to, cwd))
    const snapshot = await snapshotWorktree(cwd).catch(asClientError)
    const { sentBytes, ...received } = await sendSnapshot(
      async (method, params, timeoutMs) =>
        (await server.call(method, params, timeoutMs ? { timeoutMs } : undefined)).result,
      repo,
      snapshot,
      snapshot.branch
    ).catch(asClientError)
    const sent: SentCode = {
      ...received,
      server: to,
      repo,
      branch: snapshot.branch,
      uncommitted: snapshot.uncommitted,
      sentBytes
    }
    printResult(localSuccess(sent), json, formatSentCode)
  }
}
