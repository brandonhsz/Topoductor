// What a GitHub action names: a ref or owner/name#12 reached through the bot's installations.
import { parseConnectorRef, type ConnectorBot } from '@topo-cloud/connector-contract'
import type { ConnectorCaller } from '../connector/connector-tokens'
import { readHostBots } from '../connector/connector-hosts'
import { githubRequest, installationToken } from './github-api'
import type { GitHubAppConfig } from './github-app-config'
import type { GitHubRepoRef } from './github-threads'

// A repository, issue or pull request as people write it: owner/name, owner/name#12, or its link.
// Owners take no dots, so another service's link (linear.app/…) never reads as one.
const GITHUB_NAME =
  /^(?:https?:\/\/(?:www\.)?github\.com\/)?([A-Za-z0-9][A-Za-z0-9-]*)\/([\w.-]+?)(?:\.git)?(?:(?:\/(?:pull|issues)\/|#)(\d+))?(?:[/?#].*)?$/i

/** Whether a ref or input is GitHub's to answer. */
export function isGitHubInput(input: string): boolean {
  const ref = parseConnectorRef(input)
  return ref ? ref.source === 'github' : GITHUB_NAME.test(input.trim())
}

export function botInstallations(bot: ConnectorBot): string[] {
  return (bot.sharedAppWorkspaces ?? []).flatMap((row) =>
    row.source === 'github' ? [row.workspaceId] : []
  )
}

export async function callerBot(
  caller: ConnectorCaller,
  botId: string
): Promise<ConnectorBot | null> {
  return (
    (await readHostBots(caller.userId, caller.machineId)).find((bot) => bot.id === botId) ?? null
  )
}

type RepoAnswer = { id: number; full_name: string }

/** The repository through the first of the bot's installations that reaches it. */
async function reachRepo(
  config: GitHubAppConfig,
  installations: readonly string[],
  path: string
): Promise<GitHubRepoRef | null> {
  for (const installationId of installations) {
    const token = await installationToken(config, installationId).catch(() => null)
    const answer = token ? await githubRequest<RepoAnswer>(config, token, 'GET', path) : null
    if (answer?.ok) {
      return { installationId, repoId: String(answer.json.id), fullName: answer.json.full_name }
    }
  }
  return null
}

export type Target = { repo: GitHubRepoRef; number?: number; message?: string }

/** What a ref or input names, reached through the bot's installations; null when none reaches it. */
export async function resolveTarget(
  config: GitHubAppConfig,
  bot: ConnectorBot,
  input: string
): Promise<Target | null> {
  const installations = botInstallations(bot)
  const ref = parseConnectorRef(input)
  if (ref) {
    if (ref.source !== 'github' || !/^\d+$/.test(ref.containerId)) {
      return null
    }
    // A reinstall changes the installation id while the repository stays.
    const order = [ref.workspaceId, ...installations.filter((id) => id !== ref.workspaceId)].filter(
      (id) => installations.includes(id)
    )
    const repo = await reachRepo(config, order, `/repositories/${ref.containerId}`)
    const number = ref.threadId && /^\d+$/.test(ref.threadId) ? Number(ref.threadId) : undefined
    return repo
      ? {
          repo,
          ...(number ? { number } : {}),
          ...(ref.messageId ? { message: ref.messageId } : {})
        }
      : null
  }
  const named = GITHUB_NAME.exec(input.trim())
  if (!named) {
    return null
  }
  const repo = await reachRepo(
    config,
    installations,
    `/repos/${encodeURIComponent(named[1]!)}/${encodeURIComponent(named[2]!)}`
  )
  return repo ? { repo, ...(named[3] ? { number: Number(named[3]) } : {}) } : null
}
