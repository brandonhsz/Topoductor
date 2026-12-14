// A bot's conversation on one issue or pull request: what its starts, sends and in-thread trigger runs
// name, and where its replies are posted.
import { createHash } from 'node:crypto'
import type { Row } from '@libsql/client'
import { getDatabase } from '../database/topo-cloud-database'

export type GitHubSubjectKind = 'issue' | 'pull_request'

/** A repository the app is installed on, by its stable ids and its name now. */
export type GitHubRepoRef = { installationId: string; repoId: string; fullName: string }

export type GitHubThread = {
  externalId: string
  userId: string
  machineId: string
  botId: string
  repo: GitHubRepoRef
  number: number
  kind: GitHubSubjectKind
  /** A start went out on it, so the next ask is a send. */
  started: boolean
}

const shortHash = (value: string) =>
  createHash('sha256').update(value).digest('base64url').slice(0, 40)

export const githubThreadId = (
  repo: GitHubRepoRef,
  number: number,
  userId: string,
  botId: string
) => `ght-${shortHash(`${repo.installationId}:${repo.repoId}:${number}:${userId}:${botId}`)}`

/** An event's own conversation, bound to no thread. */
export const githubEventConversationId = (key: string) => `ghe-${shortHash(key)}`

function toThread(row: Row): GitHubThread {
  return {
    externalId: String(row.external_id),
    userId: String(row.user_id),
    machineId: String(row.machine_id),
    botId: String(row.bot_id),
    repo: {
      installationId: String(row.installation_id),
      repoId: String(row.repo_id),
      fullName: String(row.repo_full_name)
    },
    number: Number(row.number),
    kind: row.kind === 'pull_request' ? 'pull_request' : 'issue',
    started: Number(row.started) === 1
  }
}

export async function readGitHubThread(externalId: string): Promise<GitHubThread | null> {
  const db = await getDatabase()
  const row = (
    await db.execute({
      sql: 'SELECT * FROM github_threads WHERE external_id = ?',
      args: [externalId]
    })
  ).rows[0]
  return row ? toThread(row) : null
}

/** The bot's thread on that issue or pull request, made on first use; its host and name stay current. */
export async function ensureGitHubThread(
  thread: Omit<GitHubThread, 'externalId' | 'started'>,
  now = Date.now()
): Promise<GitHubThread> {
  const externalId = githubThreadId(thread.repo, thread.number, thread.userId, thread.botId)
  const db = await getDatabase()
  const row = (
    await db.execute({
      sql: `INSERT INTO github_threads (external_id, user_id, machine_id, bot_id, installation_id, repo_id,
              repo_full_name, number, kind, started, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)
            ON CONFLICT(external_id) DO UPDATE SET machine_id = excluded.machine_id,
              installation_id = excluded.installation_id, repo_full_name = excluded.repo_full_name,
              updated_at = excluded.updated_at
            RETURNING *`,
      args: [
        externalId,
        thread.userId,
        thread.machineId,
        thread.botId,
        thread.repo.installationId,
        thread.repo.repoId,
        thread.repo.fullName,
        thread.number,
        thread.kind,
        now,
        now
      ]
    })
  ).rows[0]
  return toThread(row!)
}

export async function markGitHubThreadStarted(externalId: string): Promise<void> {
  const db = await getDatabase()
  await db.execute({
    sql: 'UPDATE github_threads SET started = 1 WHERE external_id = ?',
    args: [externalId]
  })
}
