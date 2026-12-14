// The Topo app's installations: kept from installation webhooks, and read as a linked user sees them.
import type { Row } from '@libsql/client'
import { getDatabase } from '../database/topo-cloud-database'
import { githubCall, githubRequest, installationToken } from './github-api'
import type { GitHubAppConfig } from './github-app-config'
import { linkUserToken, saveLinkInstallations, type GitHubLink } from './github-links'

export type GitHubInstallationPayload = {
  id: number
  account: { id: number; login: string; type?: string } | null
  repository_selection?: string
  suspended_at?: string | null
}

export type GitHubInstallation = {
  installationId: string
  accountLogin: string
  repositorySelection: 'all' | 'selected'
  suspended: boolean
}

function toInstallation(row: Row): GitHubInstallation {
  return {
    installationId: String(row.installation_id),
    accountLogin: String(row.account_login),
    repositorySelection: row.repository_selection === 'all' ? 'all' : 'selected',
    suspended: row.suspended_at !== null
  }
}

export async function saveInstallation(
  installation: GitHubInstallationPayload,
  now = Date.now()
): Promise<void> {
  if (!installation.account) {
    return
  }
  const db = await getDatabase()
  await db.execute({
    sql: `INSERT INTO github_installations (installation_id, account_id, account_login, account_type,
            repository_selection, suspended_at, deleted_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, NULL, ?)
          ON CONFLICT(installation_id) DO UPDATE SET account_id = excluded.account_id,
            account_login = excluded.account_login, account_type = excluded.account_type,
            repository_selection = excluded.repository_selection, suspended_at = excluded.suspended_at,
            deleted_at = NULL, updated_at = excluded.updated_at`,
    args: [
      String(installation.id),
      String(installation.account.id),
      installation.account.login,
      installation.account.type ?? 'User',
      installation.repository_selection === 'all' ? 'all' : 'selected',
      installation.suspended_at ? Date.parse(installation.suspended_at) || now : null,
      now
    ]
  })
}

export async function forgetInstallation(installationId: string, now = Date.now()): Promise<void> {
  const db = await getDatabase()
  await db.execute({
    sql: 'UPDATE github_installations SET deleted_at = ?, updated_at = ? WHERE installation_id = ?',
    args: [now, now, installationId]
  })
}

export async function readInstallation(installationId: string): Promise<GitHubInstallation | null> {
  const db = await getDatabase()
  const row = (
    await db.execute({
      sql: 'SELECT * FROM github_installations WHERE installation_id = ? AND deleted_at IS NULL',
      args: [installationId]
    })
  ).rows[0]
  return row ? toInstallation(row) : null
}

/**
 * The installations a linked user can see, read with their token and kept on the link; the last
 * read when GitHub can't be asked now.
 */
export async function visibleInstallations(
  config: GitHubAppConfig,
  link: GitHubLink
): Promise<GitHubInstallation[]> {
  const token = await linkUserToken(config, link)
  const answer = token
    ? await githubRequest<{ installations?: GitHubInstallationPayload[] }>(
        config,
        token,
        'GET',
        '/user/installations?per_page=100'
      )
    : null
  if (answer?.ok && Array.isArray(answer.json.installations)) {
    const live = answer.json.installations.filter((entry) => entry.account)
    for (const installation of live) {
      await saveInstallation(installation)
    }
    const ids = live.map((entry) => String(entry.id))
    if (ids.join(',') !== link.installations.join(',')) {
      await saveLinkInstallations(link, ids)
    }
    return live.map((entry) => ({
      installationId: String(entry.id),
      accountLogin: entry.account!.login,
      repositorySelection: entry.repository_selection === 'all' ? 'all' : 'selected',
      suspended: Boolean(entry.suspended_at)
    }))
  }
  const known = await Promise.all(link.installations.map((id) => readInstallation(id)))
  return known.flatMap((entry) => (entry ? [entry] : []))
}

// The most repositories one installation lists in a state answer.
const MAX_LISTED_REPOSITORIES = 100

export type GitHubRepository = { id: number; full_name: string; private?: boolean }

/** A selected-repositories installation's repositories; null when it has every one. */
export async function installationRepositories(
  config: GitHubAppConfig,
  installation: GitHubInstallation
): Promise<GitHubRepository[] | null> {
  if (installation.repositorySelection === 'all') {
    return null
  }
  const listed = await githubCall<{ repositories: GitHubRepository[] }>(
    config,
    await installationToken(config, installation.installationId),
    'GET',
    `/installation/repositories?per_page=${MAX_LISTED_REPOSITORIES}`
  )
  return listed.repositories
}
