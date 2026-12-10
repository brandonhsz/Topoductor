import { createHash, randomBytes } from 'node:crypto'
import { CLOUD_ORIGIN, cloudFetch } from './cloud-test-server'

/** A browser on this site: keeps its cookie and follows nothing, so each redirect is checked. */
export class TestBrowser {
  cookie: string | null = null

  async get(url: string): Promise<Response> {
    return this.capture(
      await cloudFetch(url, { headers: this.cookie ? { cookie: this.cookie } : {} })
    )
  }

  async postForm(path: string, fields: Record<string, string>): Promise<Response> {
    return this.capture(
      await cloudFetch(`${CLOUD_ORIGIN}${path}`, {
        method: 'POST',
        headers: {
          'content-type': 'application/x-www-form-urlencoded',
          origin: CLOUD_ORIGIN,
          ...(this.cookie ? { cookie: this.cookie } : {})
        },
        body: new URLSearchParams(fields).toString()
      })
    )
  }

  private capture(response: Response): Response {
    const setCookie = response.headers.get('set-cookie')
    if (setCookie) {
      const pair = setCookie.split(';')[0] ?? ''
      this.cookie = pair.endsWith('=') ? null : pair
    }
    return response
  }
}

export function location(response: Response): URL {
  const value = response.headers.get('location')
  if (!value) {
    throw new Error(`expected a redirect, got ${response.status}`)
  }
  return new URL(value)
}

/** The desktop's half of PKCE, built as profile-cloud-pkce.ts does. */
export function desktopPkce() {
  const codeVerifier = randomBytes(32).toString('base64url')
  return {
    codeVerifier,
    codeChallenge: createHash('sha256').update(codeVerifier).digest('base64url'),
    nonce: randomBytes(32).toString('base64url'),
    state: randomBytes(32).toString('base64url')
  }
}

export const LOOPBACK_REDIRECT = 'http://127.0.0.1:53123/auth/callback'
export const LOCAL_PROFILE_ID = 'profile-default'
export const MACHINE_ID = 'machine_0123456789abcdef'

export function authorizeUrl(
  pkce: ReturnType<typeof desktopPkce>,
  overrides: Record<string, string> = {}
): string {
  const url = new URL('/v1/desktop/auth/authorize', CLOUD_ORIGIN)
  const params: Record<string, string> = {
    client_id: 'topo-desktop',
    response_type: 'code',
    redirect_uri: LOOPBACK_REDIRECT,
    scope: 'openid profile email offline_access',
    nonce: pkce.nonce,
    state: pkce.state,
    code_challenge: pkce.codeChallenge,
    code_challenge_method: 'S256',
    local_profile_id: LOCAL_PROFILE_ID,
    ...overrides
  }
  for (const [key, value] of Object.entries(params)) {
    url.searchParams.set(key, value)
  }
  return url.toString()
}

export async function postJson(
  path: string,
  body: unknown,
  accessToken?: string
): Promise<{ status: number; json: Record<string, unknown> }> {
  const response = await cloudFetch(`${CLOUD_ORIGIN}${path}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(accessToken ? { authorization: `Bearer ${accessToken}` } : {})
    },
    body: typeof body === 'string' ? body : JSON.stringify(body)
  })
  return { status: response.status, json: (await response.json()) as Record<string, unknown> }
}

/** Signs up through the authorize flow and returns the code the loopback would receive. */
export async function signUpThroughDesktop(
  browser: TestBrowser,
  pkce: ReturnType<typeof desktopPkce>,
  email = 'ana@example.test'
): Promise<string> {
  const toSignIn = location(await browser.get(authorizeUrl(pkce)))
  const authorize = toSignIn.searchParams.get('authorize') ?? ''
  const callback = location(
    await browser.postForm('/web/sign-up', {
      email,
      password: 'correct horse battery',
      displayName: 'Ana',
      authorize
    })
  )
  const code = callback.searchParams.get('code')
  if (!code) {
    throw new Error(`no code in ${callback}`)
  }
  return code
}

export async function exchangeCode(code: string, pkce: ReturnType<typeof desktopPkce>) {
  return postJson('/v1/desktop/auth/session', {
    code,
    codeVerifier: pkce.codeVerifier,
    nonce: pkce.nonce,
    redirectUri: LOOPBACK_REDIRECT,
    state: pkce.state,
    localProfileId: LOCAL_PROFILE_ID,
    machineId: MACHINE_ID
  })
}
