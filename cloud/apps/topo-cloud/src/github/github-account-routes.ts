// The account's GitHub routes beside connect: GET /github/state, DELETE /github/link,
// PUT /github/default-bot and GET /github/users (connector-endpoints.ts, github-messages.ts).
import {
  ConnectorGitHubDefaultBotRequestSchema,
  GITHUB_ID_PATTERN,
  GITHUB_LOGIN_PATTERN
} from '@topo-cloud/connector-contract'
import { z } from 'zod'
import { requireConnectorCaller } from '../connector/connector-tokens'
import { getDatabase } from '../database/topo-cloud-database'
import { HttpError, noContent, readJsonBody } from '../http/json-endpoint'
import { githubRequest, installationToken } from './github-api'
import type { GitHubAppConfig } from './github-app-config'
import {
  installationRepositories,
  visibleInstallations,
  type GitHubInstallation
} from './github-installations'
import { deleteGitHubLinks, readGitHubLinks, setGitHubDefaultBot } from './github-links'

type StateInstallation = {
  installationId: string
  accountLogin: string
  repositories: { fullName: string }[] | null
}

export const githubInstallUrl = (config: GitHubAppConfig) =>
  `${config.webUrl}/apps/${encodeURIComponent(config.slug)}/installations/new`

async function stateInstallation(
  config: GitHubAppConfig,
  installation: GitHubInstallation
): Promise<StateInstallation> {
  // Listed as none when GitHub can't say now, never as every repository.
  const repositories = await installationRepositories(config, installation).catch(() => [])
  return {
    installationId: installation.installationId,
    accountLogin: installation.accountLogin,
    repositories: repositories?.map((repo) => ({ fullName: repo.full_name })) ?? null
  }
}

/** GET /v1/connector/github/state: every linked user, oldest first, and the installations they see. */
export async function gitHubState(config: GitHubAppConfig, request: Request) {
  const caller = await requireConnectorCaller(request)
  const links = await readGitHubLinks(caller.userId)
  const seen = new Map<string, GitHubInstallation>()
  const accounts = []
  for (const link of links) {
    const visible = (await visibleInstallations(config, link)).filter((entry) => !entry.suspended)
    for (const installation of visible) {
      seen.set(installation.installationId, installation)
    }
    accounts.push({
      userId: link.githubUserId,
      login: link.login,
      installations: visible.map((entry) => entry.installationId),
      defaultBotId: link.defaultBotId
    })
  }
  const [first] = links
  return {
    installUrl: githubInstallUrl(config),
    account: first ? { userId: first.githubUserId, login: first.login } : null,
    accounts,
    installations: await Promise.all(
      [...seen.values()].map((installation) => stateInstallation(config, installation))
    ),
    defaultBotId: first?.defaultBotId ?? null
  }
}

/** DELETE /v1/connector/github/link[?userId=]: one linked user, or every one. */
export async function unlinkGitHub(request: Request): Promise<Response> {
  const caller = await requireConnectorCaller(request)
  const userId = new URL(request.url).searchParams.get('userId')
  if (userId !== null && !GITHUB_ID_PATTERN.test(userId)) {
    throw new HttpError(400, 'invalid_request')
  }
  await deleteGitHubLinks(caller.userId, userId ?? undefined)
  return noContent()
}

const DefaultBotRequest = ConnectorGitHubDefaultBotRequestSchema.extend({
  userId: z.string().regex(GITHUB_ID_PATTERN).optional()
})

/** PUT /v1/connector/github/default-bot: one of the account's own bots, or null, for a linked user. */
export async function putGitHubDefaultBot(request: Request): Promise<Response> {
  const caller = await requireConnectorCaller(request)
  const body = await readJsonBody(request, DefaultBotRequest)
  if (body.botId !== null) {
    const db = await getDatabase()
    const owned = (
      await db.execute({
        sql: 'SELECT 1 FROM connector_host_bots WHERE user_id = ? AND bot_id = ? LIMIT 1',
        args: [caller.userId, body.botId]
      })
    ).rows[0]
    if (!owned) {
      throw new HttpError(404, 'unknown_bot')
    }
  }
  const links = await readGitHubLinks(caller.userId)
  const link = body.userId ? links.find((entry) => entry.githubUserId === body.userId) : links[0]
  if (!link || !(await setGitHubDefaultBot(caller.userId, link.githubUserId, body.botId))) {
    throw new HttpError(404, 'not_linked')
  }
  return noContent()
}

/** A token any of the app's installations lends for public reads; null when there is none. */
export async function anyInstallationToken(config: GitHubAppConfig): Promise<string | null> {
  const db = await getDatabase()
  const rows = (
    await db.execute(
      `SELECT installation_id FROM github_installations
       WHERE deleted_at IS NULL AND suspended_at IS NULL ORDER BY updated_at DESC LIMIT 3`
    )
  ).rows
  for (const row of rows) {
    const token = await installationToken(config, String(row.installation_id)).catch(() => null)
    if (token) {
      return token
    }
  }
  return null
}

/** GET /v1/connector/github/users?q=<login>: the GitHub user with exactly that login. */
export async function findGitHubUsers(config: GitHubAppConfig, request: Request) {
  await requireConnectorCaller(request)
  const query = new URL(request.url).searchParams.get('q')?.trim().replace(/^@/, '') ?? ''
  if (!GITHUB_LOGIN_PATTERN.test(query)) {
    return { members: [], complete: true }
  }
  const token = await anyInstallationToken(config)
  const answer = await githubRequest<{ id?: number; login?: string }>(
    config,
    token ?? '',
    'GET',
    `/users/${encodeURIComponent(query)}`
  )
  if (answer.status === 404) {
    return { members: [], complete: true }
  }
  if (!answer.ok || !answer.json.id || !answer.json.login) {
    throw new HttpError(503, 'github_unavailable')
  }
  return { members: [{ id: String(answer.json.id), name: answer.json.login }], complete: true }
}
