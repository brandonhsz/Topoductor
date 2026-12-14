// A Topo account's linked GitHub users: who counts as a bot's owner on GitHub, the user token their
// installations are read with, and the bot their bare asks go to.
import type { Row } from '@libsql/client'
import { sealWithKey, unsealWithKey } from '../auth/opaque-tokens'
import { getDatabase } from '../database/topo-cloud-database'
import { refreshUserTokens, type GitHubUserTokens } from './github-api'
import type { GitHubAppConfig } from './github-app-config'

export type GitHubLink = {
  userId: string
  githubUserId: string
  login: string
  name: string
  defaultBotId: string | null
  /** Installation ids this user could see when last read. */
  installations: string[]
  linkedAt: number
  tokensSealed: string | null
}

const TOKENS_CONTEXT = (userId: string, githubUserId: string) =>
  `github-user-tokens:${userId}:${githubUserId}`

function toLink(row: Row): GitHubLink {
  return {
    userId: String(row.user_id),
    githubUserId: String(row.github_user_id),
    login: String(row.login),
    name: String(row.name),
    defaultBotId: typeof row.default_bot_id === 'string' ? row.default_bot_id : null,
    installations: JSON.parse(String(row.installations_json)) as string[],
    linkedAt: Number(row.linked_at),
    tokensSealed: typeof row.tokens_sealed === 'string' ? row.tokens_sealed : null
  }
}

/** The account's links, oldest first. */
export async function readGitHubLinks(userId: string): Promise<GitHubLink[]> {
  const db = await getDatabase()
  const rows = (
    await db.execute({
      sql: 'SELECT * FROM github_links WHERE user_id = ? ORDER BY linked_at, github_user_id',
      args: [userId]
    })
  ).rows
  return rows.map(toLink)
}

/** Every Topo account this GitHub user is linked to. */
export async function linksOfGitHubUser(githubUserId: string): Promise<GitHubLink[]> {
  const db = await getDatabase()
  const rows = (
    await db.execute({
      sql: 'SELECT * FROM github_links WHERE github_user_id = ? ORDER BY linked_at',
      args: [githubUserId]
    })
  ).rows
  return rows.map(toLink)
}

export function sealUserTokens(
  config: GitHubAppConfig,
  userId: string,
  githubUserId: string,
  tokens: GitHubUserTokens
): string {
  return sealWithKey(
    config.sealingKey,
    JSON.stringify(tokens),
    TOKENS_CONTEXT(userId, githubUserId)
  )
}

export async function saveGitHubLink(
  link: Omit<GitHubLink, 'defaultBotId' | 'linkedAt'>,
  now = Date.now()
): Promise<void> {
  const db = await getDatabase()
  // A relink keeps when it was first linked, and its default bot.
  await db.execute({
    sql: `INSERT INTO github_links (user_id, github_user_id, login, name, default_bot_id, tokens_sealed,
            installations_json, linked_at, updated_at)
          VALUES (?, ?, ?, ?, NULL, ?, ?, ?, ?)
          ON CONFLICT(user_id, github_user_id) DO UPDATE SET login = excluded.login, name = excluded.name,
            tokens_sealed = excluded.tokens_sealed, installations_json = excluded.installations_json,
            updated_at = excluded.updated_at`,
    args: [
      link.userId,
      link.githubUserId,
      link.login,
      link.name,
      link.tokensSealed,
      JSON.stringify(link.installations),
      now,
      now
    ]
  })
}

/** Unlinks one GitHub user, or with none every one; whether any was linked. */
export async function deleteGitHubLinks(userId: string, githubUserId?: string): Promise<boolean> {
  const db = await getDatabase()
  const deleted = await db.execute(
    githubUserId === undefined
      ? { sql: 'DELETE FROM github_links WHERE user_id = ?', args: [userId] }
      : {
          sql: 'DELETE FROM github_links WHERE user_id = ? AND github_user_id = ?',
          args: [userId, githubUserId]
        }
  )
  return deleted.rowsAffected > 0
}

export async function setGitHubDefaultBot(
  userId: string,
  githubUserId: string,
  botId: string | null,
  now = Date.now()
): Promise<boolean> {
  const db = await getDatabase()
  const updated = await db.execute({
    sql: `UPDATE github_links SET default_bot_id = ?, updated_at = ? WHERE user_id = ? AND github_user_id = ?`,
    args: [botId, now, userId, githubUserId]
  })
  return updated.rowsAffected > 0
}

export async function saveLinkInstallations(
  link: GitHubLink,
  installations: string[]
): Promise<void> {
  const db = await getDatabase()
  await db.execute({
    sql: 'UPDATE github_links SET installations_json = ? WHERE user_id = ? AND github_user_id = ?',
    args: [JSON.stringify(installations), link.userId, link.githubUserId]
  })
}

// A token this close to its expiry is refreshed first.
const REFRESH_MARGIN_MS = 5 * 60_000

/** The link's usable user token, refreshed (and saved) when it is about to expire; null when GitHub took it back. */
export async function linkUserToken(
  config: GitHubAppConfig,
  link: GitHubLink,
  now = Date.now()
): Promise<string | null> {
  const opened =
    link.tokensSealed &&
    unsealWithKey(
      config.sealingKey,
      link.tokensSealed,
      TOKENS_CONTEXT(link.userId, link.githubUserId)
    )
  if (!opened) {
    return null
  }
  const tokens = JSON.parse(opened) as GitHubUserTokens
  if (tokens.accessExpiresAt === null || tokens.accessExpiresAt - REFRESH_MARGIN_MS > now) {
    return tokens.accessToken
  }
  if (
    !tokens.refreshToken ||
    (tokens.refreshExpiresAt !== null && tokens.refreshExpiresAt <= now)
  ) {
    return null
  }
  const refreshed = await refreshUserTokens(config, tokens.refreshToken, now)
  if (!refreshed) {
    return null
  }
  const db = await getDatabase()
  await db.execute({
    sql: 'UPDATE github_links SET tokens_sealed = ?, updated_at = ? WHERE user_id = ? AND github_user_id = ?',
    args: [
      sealUserTokens(config, link.userId, link.githubUserId, refreshed),
      now,
      link.userId,
      link.githubUserId
    ]
  })
  return refreshed.accessToken
}

/** The account's linked GitHub ids: each counts as the owner of the account's bots. */
export async function ownerGitHubIds(userId: string): Promise<Set<string>> {
  return new Set((await readGitHubLinks(userId)).map((link) => link.githubUserId))
}
