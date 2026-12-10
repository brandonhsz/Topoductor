// The Linear workspaces Topo's app is installed in, and the app's own token in each (actor=app).
import { sealWithKey, unsealWithKey } from '../auth/opaque-tokens'
import { getDatabase } from '../database/topo-cloud-database'
import { HttpError } from '../http/json-endpoint'
import { LinearAuthError, refreshAppTokens, type LinearTokens } from './linear-api'
import type { LinearConfig } from './linear-config'

// A token this close to its end is refreshed before use.
const REFRESH_MARGIN_MS = 5 * 60_000

export type LinearWorkspace = {
  workspaceId: string
  name: string
  urlKey: string
  appUserId: string | null
  installed: boolean
}

const tokenContext = (workspaceId: string) => `linear-app:${workspaceId}`

export async function readLinearWorkspace(workspaceId: string): Promise<LinearWorkspace | null> {
  const db = await getDatabase()
  const row = (
    await db.execute({
      sql: 'SELECT * FROM linear_workspaces WHERE workspace_id = ?',
      args: [workspaceId]
    })
  ).rows[0]
  return row
    ? {
        workspaceId: String(row.workspace_id),
        name: String(row.name),
        urlKey: String(row.url_key),
        appUserId: row.app_user_id === null ? null : String(row.app_user_id),
        installed: row.token_sealed !== null && row.uninstalled_at === null
      }
    : null
}

/** Keeps a workspace's name and address current, as a sign-in into it sees them. */
export async function noteLinearWorkspace(
  workspace: { id: string; name: string; urlKey: string },
  now = Date.now()
): Promise<void> {
  const db = await getDatabase()
  await db.execute({
    sql: `INSERT INTO linear_workspaces (workspace_id, name, url_key, updated_at) VALUES (?, ?, ?, ?)
          ON CONFLICT(workspace_id) DO UPDATE SET name = excluded.name, url_key = excluded.url_key,
            updated_at = excluded.updated_at`,
    args: [workspace.id, workspace.name, workspace.urlKey, now]
  })
}

export async function saveLinearInstall(
  config: LinearConfig,
  install: {
    workspace: { id: string; name: string; urlKey: string }
    appUserId: string
    tokens: LinearTokens
    installedByUserId: string | null
  },
  now = Date.now()
): Promise<void> {
  const db = await getDatabase()
  const { workspace, tokens } = install
  await db.execute({
    sql: `INSERT INTO linear_workspaces (workspace_id, name, url_key, app_user_id, token_sealed, scopes,
            installed_by_user_id, installed_at, uninstalled_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, ?)
          ON CONFLICT(workspace_id) DO UPDATE SET name = excluded.name, url_key = excluded.url_key,
            app_user_id = excluded.app_user_id, token_sealed = excluded.token_sealed,
            scopes = excluded.scopes, installed_by_user_id = excluded.installed_by_user_id,
            installed_at = excluded.installed_at, uninstalled_at = NULL, updated_at = excluded.updated_at`,
    args: [
      workspace.id,
      workspace.name,
      workspace.urlKey,
      install.appUserId,
      sealTokens(config, workspace.id, tokens),
      tokens.scope,
      install.installedByUserId,
      now,
      now
    ]
  })
}

/** Linear says the app was revoked there, or its token stopped working. */
export async function markLinearUninstalled(workspaceId: string, now = Date.now()): Promise<void> {
  const db = await getDatabase()
  await db.execute({
    sql: `UPDATE linear_workspaces SET token_sealed = NULL, uninstalled_at = ?, updated_at = ?
          WHERE workspace_id = ?`,
    args: [now, now, workspaceId]
  })
}

function sealTokens(config: LinearConfig, workspaceId: string, tokens: LinearTokens): string {
  return sealWithKey(config.sealingKey, JSON.stringify(tokens), tokenContext(workspaceId))
}

/**
 * The app's access token in a workspace, refreshed when near its end; null when Topo isn't installed
 * there or Linear no longer takes its grant.
 */
export async function linearAppToken(
  config: LinearConfig,
  workspaceId: string,
  now = Date.now(),
  forceRefresh = false
): Promise<string | null> {
  const db = await getDatabase()
  const row = (
    await db.execute({
      sql: 'SELECT token_sealed FROM linear_workspaces WHERE workspace_id = ? AND uninstalled_at IS NULL',
      args: [workspaceId]
    })
  ).rows[0]
  const sealed = typeof row?.token_sealed === 'string' ? row.token_sealed : null
  const opened = sealed && unsealWithKey(config.sealingKey, sealed, tokenContext(workspaceId))
  if (!opened) {
    return null
  }
  const tokens = JSON.parse(opened) as LinearTokens
  if (!forceRefresh && tokens.expiresAt - REFRESH_MARGIN_MS > now) {
    return tokens.accessToken
  }
  try {
    const fresh = await refreshAppTokens(config, tokens.refreshToken, now)
    // Conditional on the pair we read, so two refreshes at once keep the newer.
    await db.execute({
      sql: `UPDATE linear_workspaces SET token_sealed = ?, updated_at = ?
            WHERE workspace_id = ? AND token_sealed = ?`,
      args: [sealTokens(config, workspaceId, fresh), now, workspaceId, sealed]
    })
    return fresh.accessToken
  } catch (error) {
    if (!(error instanceof LinearAuthError)) {
      throw error
    }
    // A refresh racing ours spent the refresh token: its pair is the one to use.
    const current = (
      await db.execute({
        sql: 'SELECT token_sealed FROM linear_workspaces WHERE workspace_id = ? AND uninstalled_at IS NULL',
        args: [workspaceId]
      })
    ).rows[0]?.token_sealed
    const raced =
      typeof current === 'string' && current !== sealed
        ? unsealWithKey(config.sealingKey, current, tokenContext(workspaceId))
        : null
    if (raced) {
      return (JSON.parse(raced) as LinearTokens).accessToken
    }
    await markLinearUninstalled(workspaceId, now)
    return null
  }
}

/**
 * Runs `work` with the app's token in the workspace; a token Linear refuses early is refreshed and
 * tried once more. 409 not_installed when Topo isn't installed there (any more).
 */
export async function withLinearAppToken<T>(
  config: LinearConfig,
  workspaceId: string,
  work: (token: string) => Promise<T>
): Promise<T> {
  const token = await linearAppToken(config, workspaceId)
  if (!token) {
    throw new HttpError(409, 'not_installed')
  }
  try {
    return await work(token)
  } catch (error) {
    if (!(error instanceof LinearAuthError)) {
      throw error
    }
  }
  const fresh = await linearAppToken(config, workspaceId, Date.now(), true)
  if (!fresh) {
    throw new HttpError(409, 'not_installed')
  }
  return work(fresh)
}
