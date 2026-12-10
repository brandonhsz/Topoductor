// A Topo GitHub app for tests: its settings in env, a fake GitHub (REST and OAuth) behind the global
// fetch, and webhooks signed as GitHub signs them.
import { createHash, createHmac, generateKeyPairSync, randomUUID, verify } from 'node:crypto'
import { vi } from 'vitest'
import { forgetInstallationTokens } from '../src/github/github-api'
import { CLOUD_ORIGIN, cloudFetch } from './cloud-test-server'
import type { Answer } from './connector-host'

export const GITHUB_WEBHOOK_SECRET = 'test-webhook-secret'
export const GITHUB_API = 'https://api.github.test'
export const GITHUB_WEB = 'https://github.test'

const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
const PRIVATE_PEM = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString()

/** The app's settings, with the PEM on one line as an env var keeps it. */
export function useGitHubAppEnv(): void {
  process.env.GITHUB_APP_ID = '424242'
  process.env.GITHUB_APP_SLUG = 'topo-bots'
  process.env.GITHUB_APP_CLIENT_ID = 'Iv1.testclient'
  process.env.GITHUB_APP_CLIENT_SECRET = 'test-client-secret'
  process.env.GITHUB_APP_PRIVATE_KEY = PRIVATE_PEM.replace(/\n/g, '\\n')
  process.env.GITHUB_APP_WEBHOOK_SECRET = GITHUB_WEBHOOK_SECRET
  process.env.GITHUB_API_URL = GITHUB_API
  process.env.GITHUB_WEB_URL = GITHUB_WEB
  delete process.env.TOPO_CLOUD_GITHUB
  forgetInstallationTokens()
}

export function clearGitHubAppEnv(): void {
  for (const name of [
    'GITHUB_APP_ID',
    'GITHUB_APP_SLUG',
    'GITHUB_APP_CLIENT_ID',
    'GITHUB_APP_CLIENT_SECRET',
    'GITHUB_APP_PRIVATE_KEY',
    'GITHUB_APP_WEBHOOK_SECRET'
  ]) {
    delete process.env[name]
  }
}

/** A JSON body the cloud sent GitHub; `{}` when the request had none. */
export type GitHubRequestBody = {
  body?: string
  comments?: { line: number }[]
  [field: string]: unknown
}

export type GitHubCall = {
  method: string
  path: string
  body: GitHubRequestBody
  authorization: string | null
}
type Route = (call: GitHubCall) => { status?: number; json: unknown } | undefined

function jwtValid(authorization: string | null): boolean {
  const token = authorization?.replace(/^Bearer /, '') ?? ''
  const [header, payload, signature] = token.split('.')
  if (!header || !payload || !signature) {
    return false
  }
  const claims = JSON.parse(Buffer.from(payload, 'base64url').toString()) as {
    iss: string
    exp: number
  }
  return (
    claims.iss === 'Iv1.testclient' &&
    claims.exp * 1000 > Date.now() &&
    verify(
      'RSA-SHA256',
      Buffer.from(`${header}.${payload}`),
      publicKey,
      Buffer.from(signature, 'base64url')
    )
  )
}

/**
 * GitHub, faked: routes by "METHOD /path" (query left off), each answering a JSON body. Installation
 * tokens are minted only for a valid app JWT, and every call is recorded.
 */
export class FakeGitHub {
  readonly calls: GitHubCall[] = []
  private readonly routes = new Map<string, Route>()

  constructor() {
    this.on('POST /app/installations/:id/access_tokens', (call) =>
      jwtValid(call.authorization)
        ? {
            status: 201,
            json: {
              token: `ghs_installation_${call.path.split('/')[3]}`,
              expires_at: new Date(Date.now() + 3600_000).toISOString()
            }
          }
        : { status: 401, json: { message: 'Bad credentials' } }
    )
  }

  /** `pattern` is "METHOD /path" with :name segments; a later route for the same pattern wins. */
  on(pattern: string, route: Route): this {
    this.routes.set(pattern, route)
    return this
  }

  install(): this {
    vi.stubGlobal('fetch', async (input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(input instanceof Request ? input.url : input.toString())
      const method = (init?.method ?? 'GET').toUpperCase()
      const headers = new Headers(init?.headers)
      const path = url.origin === GITHUB_WEB ? url.pathname : url.pathname
      const call: GitHubCall = {
        method,
        path: `${path}${url.search}`,
        body: typeof init?.body === 'string' ? (JSON.parse(init.body) as GitHubRequestBody) : {},
        authorization: headers.get('authorization')
      }
      this.calls.push(call)
      for (const [pattern, route] of [...this.routes.entries()].toReversed()) {
        const [wantedMethod, wantedPath] = pattern.split(' ')
        if (wantedMethod !== method || !samePath(wantedPath!, path)) {
          continue
        }
        const answer = route(call)
        if (answer) {
          return Response.json(answer.json, { status: answer.status ?? 200 })
        }
      }
      return Response.json({ message: 'Not Found' }, { status: 404 })
    })
    return this
  }

  posted(pathPrefix: string): GitHubCall[] {
    return this.calls.filter((call) => call.method === 'POST' && call.path.startsWith(pathPrefix))
  }
}

function samePath(pattern: string, path: string): boolean {
  const wanted = pattern.split('/')
  const parts = path.split('/')
  return (
    wanted.length === parts.length &&
    wanted.every((segment, index) => segment.startsWith(':') || segment === parts[index])
  )
}

export const INSTALLATION_ID = '9001'
export const REPO = { id: 555, full_name: 'avena-health/api' }

/** A webhook as GitHub sends it, signed with the app's webhook secret. */
export async function sendGitHubWebhook(
  event: string,
  payload: Record<string, unknown>,
  options: { deliveryId?: string; secret?: string } = {}
): Promise<Answer> {
  const body = JSON.stringify({
    installation: { id: Number(INSTALLATION_ID) },
    repository: REPO,
    ...payload
  })
  const signature = createHmac('sha256', options.secret ?? GITHUB_WEBHOOK_SECRET)
    .update(body)
    .digest('hex')
  const response = await cloudFetch(`${CLOUD_ORIGIN}/v1/github/webhook`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-github-event': event,
      'x-github-delivery': options.deliveryId ?? randomUUID(),
      'x-hub-signature-256': `sha256=${signature}`
    },
    body
  })
  const text = await response.text()
  return {
    status: response.status,
    json: text ? (JSON.parse(text) as Record<string, unknown>) : {},
    headers: response.headers
  }
}

export const person = (id: number, login: string) => ({
  id,
  login,
  type: 'User',
  avatar_url: `https://avatars.test/${login}`
})

/** A bot that is on GitHub in the test installation, with these GitHub people on its Who can ask. */
export function githubBot(
  id: string,
  handle: string,
  members: string[] = [],
  extra: Record<string, unknown> = {}
) {
  return {
    id,
    name: `Bot ${handle}`,
    agent: 'claude',
    members: [],
    paused: false,
    handle,
    sharedAppWorkspaces: [{ source: 'github', workspaceId: INSTALLATION_ID, members }],
    ...extra
  }
}

export function githubRule(id: string, event: string, extra: Record<string, unknown> = {}) {
  return {
    id,
    automationId: `auto-${id}`,
    botId: 'bot-1',
    source: 'github',
    event,
    graceMinutes: 60,
    ...extra
  }
}

export type SignInGitHub = { github: FakeGitHub; challenges: Map<string, string> }

export function fakeGitHubForSignIn(options: { installations?: unknown[] } = {}): SignInGitHub {
  const challenges = new Map<string, string>()
  const github = new FakeGitHub()
    .on('POST /login/oauth/access_token', (call) => {
      const body = call.body as {
        code: string
        code_verifier: string
        client_secret: string
        grant_type?: string
      }
      if (body.grant_type === 'refresh_token') {
        return {
          json: { access_token: 'ghu_refreshed', expires_in: 28800, refresh_token: 'ghr_2' }
        }
      }
      const challenge = createHash('sha256').update(body.code_verifier).digest('base64url')
      return body.client_secret === 'test-client-secret' && challenges.get(body.code) === challenge
        ? {
            json: {
              access_token: 'ghu_user',
              expires_in: 28800,
              refresh_token: 'ghr_1',
              refresh_token_expires_in: 15897600
            }
          }
        : { json: { error: 'bad_verification_code' } }
    })
    .on('GET /user', () => ({ json: { id: 7001, login: 'dana', name: 'Dana Díaz' } }))
    .on('GET /user/installations', (call) =>
      call.authorization?.startsWith('Bearer ghu_')
        ? {
            json: {
              installations: options.installations ?? [
                {
                  id: Number(INSTALLATION_ID),
                  account: { id: 1, login: 'avena-health', type: 'Organization' },
                  repository_selection: 'selected'
                }
              ]
            }
          }
        : { status: 401, json: {} }
    )
    .on('GET /installation/repositories', () => ({ json: { repositories: [REPO] } }))
    .on('GET /app/installations/:id', () => ({
      json: {
        id: Number(INSTALLATION_ID),
        account: { id: 1, login: 'avena-health', type: 'Organization' },
        repository_selection: 'selected'
      }
    }))
    .install()
  return { github, challenges }
}

/** GitHub's redirect to the callback once the person approves `authorize`, as the browser follows it. */
export async function gitHubRedirectsBack(
  authorize: URL,
  challenges: Map<string, string>
): Promise<Response> {
  const code = `code-${randomUUID()}`
  challenges.set(code, authorize.searchParams.get('code_challenge')!)
  const state = authorize.searchParams.get('state')!
  return cloudFetch(
    `${CLOUD_ORIGIN}/v1/github/callback?code=${code}&state=${encodeURIComponent(state)}`
  )
}
