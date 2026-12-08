import { app } from 'electron'
import { jsonFields } from './claude-artifact-json-fields'

// HTTP client for the `cloud/apps/artifact-store` Worker that keeps Topo's copies of Claude artifacts.

export type ClaudeArtifactStoreFailureReason =
  | 'store-unavailable'
  | 'not-found'
  | 'too-large'
  | 'rejected'
  | 'failed'

export type ClaudeArtifactStoreFailure = {
  ok: false
  reason: ClaudeArtifactStoreFailureReason
  retryable: boolean
}

export type ClaudeArtifactStoreResult<T> = { ok: true; value: T } | ClaudeArtifactStoreFailure

export type ClaudeArtifactStoreClientOptions = {
  resolveUrl: () => string | null
  resolveToken: () => string | null | Promise<string | null>
  fetch?: typeof fetch
}

const ARTIFACT_ID = /^[A-Za-z0-9-]{10,64}$/u
const VERSION_ID = /^[A-Za-z0-9._-]{1,128}$/u
const REQUEST_TIMEOUT_MS = 60_000
const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]'])

/** Substituted by electron.vite.config.ts; undeclared in the CLI build that also reaches this module. */
declare const TOPO_CLAUDE_ARTIFACT_STORE_URL: string | null | undefined

function isPackaged(): boolean {
  try {
    return app?.isPackaged === true
  } catch {
    return false
  }
}

function buildStoreUrl(): string | null {
  return typeof TOPO_CLAUDE_ARTIFACT_STORE_URL === 'string' ? TOPO_CLAUDE_ARTIFACT_STORE_URL : null
}

/** The Worker origin from env or the build; null when unset or unsafe (HTTPS, or loopback HTTP in dev). */
export function resolveClaudeArtifactStoreUrl(
  env: NodeJS.ProcessEnv = process.env,
  packaged = isPackaged(),
  buildUrl: string | null = buildStoreUrl()
): string | null {
  const candidate = env.TOPO_CLAUDE_ARTIFACT_STORE_URL?.trim() || buildUrl?.trim()
  if (!candidate) {
    return null
  }
  let url: URL
  try {
    url = new URL(candidate)
  } catch {
    return null
  }
  const loopback = LOOPBACK_HOSTS.has(url.hostname)
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback && !packaged)) {
    return null
  }
  if (url.username || url.password || url.search || url.hash || url.pathname !== '/') {
    return null
  }
  return url.origin
}

export function isClaudeArtifactStorePath(path: string): boolean {
  return (
    path.length > 0 &&
    !path.startsWith('/') &&
    !path.includes('\\') &&
    !path.split('/').some((segment) => segment === '..' || segment === '.' || segment === '')
  )
}

function failure(
  reason: ClaudeArtifactStoreFailureReason,
  retryable: boolean
): ClaudeArtifactStoreFailure {
  return { ok: false, reason, retryable }
}

function failureForStatus(status: number): ClaudeArtifactStoreFailure {
  if (status === 404) {
    return failure('not-found', false)
  }
  if (status === 413) {
    return failure('too-large', false)
  }
  // 401: the relay token may have rotated; 408/429/5xx: the Worker or network may recover.
  const retryable = status === 401 || status === 408 || status === 429 || status >= 500
  return failure(retryable ? 'failed' : 'rejected', retryable)
}

function expiryIso(value: unknown): string | null {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
    // Seconds and milliseconds both occur in Worker answers; 1e12 ms is 2001.
    return new Date(value < 1e12 ? value * 1000 : value).toISOString()
  }
  if (typeof value === 'string' && Number.isFinite(Date.parse(value))) {
    return new Date(Date.parse(value)).toISOString()
  }
  return null
}

export class ClaudeArtifactStoreClient {
  private readonly options: ClaudeArtifactStoreClientOptions

  constructor(options: ClaudeArtifactStoreClientOptions) {
    this.options = options
  }

  isConfigured(): boolean {
    return this.options.resolveUrl() !== null
  }

  async putFile(
    artifactId: string,
    versionId: string,
    path: string,
    bytes: Uint8Array<ArrayBuffer>,
    contentType: string
  ): Promise<ClaudeArtifactStoreResult<void>> {
    if (!isClaudeArtifactStorePath(path)) {
      return failure('rejected', false)
    }
    const encoded = path.split('/').map(encodeURIComponent).join('/')
    const answer = await this.send(
      artifactId,
      `versions/${versionId}/files/${encoded}`,
      { method: 'PUT', body: bytes, contentType },
      versionId
    )
    return answer.ok ? { ok: true, value: undefined } : answer
  }

  async inherit(
    artifactId: string,
    versionId: string,
    fromVersionId: string
  ): Promise<ClaudeArtifactStoreResult<string[]>> {
    if (!VERSION_ID.test(fromVersionId)) {
      return failure('rejected', false)
    }
    const answer = await this.send(
      artifactId,
      `versions/${versionId}/inherit`,
      { method: 'POST', json: { fromVersionId } },
      versionId
    )
    if (!answer.ok) {
      return answer
    }
    const copied = jsonFields(answer.value)?.copied
    return {
      ok: true,
      value: Array.isArray(copied)
        ? copied.filter((path): path is string => typeof path === 'string')
        : []
    }
  }

  async view(
    artifactId: string,
    versionId: string,
    entryPath: string
  ): Promise<ClaudeArtifactStoreResult<{ contentUrl: string; expiresAt: string }>> {
    const answer = await this.send(
      artifactId,
      `versions/${versionId}/view`,
      { method: 'POST', json: { entryPath } },
      versionId
    )
    if (!answer.ok) {
      return answer
    }
    const body = jsonFields(answer.value)
    const expiresAt = expiryIso(body?.expiresAt)
    const base = this.options.resolveUrl()
    if (typeof body?.contentUrl !== 'string' || !expiresAt || !base) {
      return failure('rejected', false)
    }
    try {
      if (new URL(body.contentUrl).origin !== base) {
        return failure('rejected', false)
      }
    } catch {
      return failure('rejected', false)
    }
    return { ok: true, value: { contentUrl: body.contentUrl, expiresAt } }
  }

  async deleteVersion(
    artifactId: string,
    versionId: string
  ): Promise<ClaudeArtifactStoreResult<void>> {
    const answer = await this.send(
      artifactId,
      `versions/${versionId}`,
      { method: 'DELETE' },
      versionId
    )
    return answer.ok ? { ok: true, value: undefined } : answer
  }

  async deleteArtifact(artifactId: string): Promise<ClaudeArtifactStoreResult<void>> {
    const answer = await this.send(artifactId, null, { method: 'DELETE' }, null)
    return answer.ok ? { ok: true, value: undefined } : answer
  }

  private async send(
    artifactId: string,
    tail: string | null,
    request: {
      method: string
      body?: Uint8Array<ArrayBuffer>
      contentType?: string
      json?: unknown
    },
    versionId: string | null
  ): Promise<ClaudeArtifactStoreResult<unknown>> {
    if (!ARTIFACT_ID.test(artifactId) || (versionId !== null && !VERSION_ID.test(versionId))) {
      return failure('rejected', false)
    }
    const base = this.options.resolveUrl()
    if (!base) {
      return failure('store-unavailable', false)
    }
    const token = await this.options.resolveToken()
    if (!token) {
      return failure('store-unavailable', true)
    }
    const headers: Record<string, string> = { authorization: `Bearer ${token}` }
    let body: BodyInit | undefined
    if (request.json !== undefined) {
      headers['content-type'] = 'application/json'
      body = JSON.stringify(request.json)
    } else if (request.body) {
      headers['content-type'] = request.contentType ?? 'application/octet-stream'
      body = request.body
    }
    const path = `${base}/v1/claude-artifacts/${artifactId}${tail ? `/${tail}` : ''}`
    let response: Response
    try {
      response = await (this.options.fetch ?? fetch)(path, {
        method: request.method,
        headers,
        body,
        redirect: 'error',
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
      })
    } catch {
      return failure('failed', true)
    }
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined)
      return failureForStatus(response.status)
    }
    if (response.status === 204) {
      return { ok: true, value: null }
    }
    try {
      const value: unknown = await response.json()
      return { ok: true, value }
    } catch {
      return { ok: true, value: null }
    }
  }
}
