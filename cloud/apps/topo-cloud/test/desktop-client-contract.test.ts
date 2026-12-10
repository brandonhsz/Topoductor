import { existsSync } from 'node:fs'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import { resolveConnectorToken } from '../src/connector/connector-tokens'
import { cloudFetch, useFreshCloudDatabase } from './cloud-test-server'
import { location, TestBrowser } from './browser-session'

// Drives the desktop's own cloud client (src/main/...) against these route handlers. Its imports
// resolve from the repository root, which cloud-only CI doesn't install, so the suite skips there.
const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), '../../../..')
const desktopInstalled = existsSync(join(REPO_ROOT, 'node_modules/zod/package.json'))
const ORIGIN = 'http://127.0.0.1:3999'

function desktopModule(path: string): string {
  return join(REPO_ROOT, 'src/main', path)
}

// Local shapes of the desktop functions called here: importing their types would pull the desktop's
// sources (and its build constants) into this app's typecheck.
type AuthConfig = {
  apiBaseUrl: string
  authorizeEndpoint: string
  connectorTokenEndpoint: string
  clientId: string
  scope: string
}
type SessionTokens = { accessToken: string; refreshToken: string }
type Exchanged = SessionTokens & {
  expiresAt: number
  wakeToken?: unknown
  cloud: { userId: string; email: string; activeOrgId?: string }
  organizations?: { orgId: string; name: string }[]
  capabilities: { flags: Record<string, boolean> }
}
type DesktopClient = {
  exchangeTopoCloudAuthCode(config: AuthConfig, args: Record<string, string>): Promise<Exchanged>
  refreshTopoCloudCapabilities(
    config: AuthConfig,
    session: SessionTokens
  ): Promise<Pick<Exchanged, 'organizations' | 'capabilities'> & { cloud?: Exchanged['cloud'] }>
  refreshTopoCloudSession(
    config: AuthConfig,
    session: SessionTokens,
    machineId?: string
  ): Promise<Exchanged>
  selectTopoCloudOrg(config: AuthConfig, session: SessionTokens, orgId: string): Promise<Exchanged>
  createTopoCloudProfile(
    config: AuthConfig,
    session: SessionTokens,
    args: { orgId?: string; name?: string }
  ): Promise<Exchanged>
  revokeTopoCloudSession(config: AuthConfig, session: SessionTokens): Promise<void>
}
type DesktopPkce = {
  createTopoCloudPkceSecrets(): {
    codeVerifier: string
    codeChallenge: string
    nonce: string
    state: string
  }
}
type DesktopConfig = {
  getTopoCloudAuthConfig(
    env: Record<string, string>,
    packaged: boolean,
    managed: boolean,
    buildApiUrl: string | null
  ): { configured: true; config: AuthConfig } | { configured: false; setupMessage: string }
}
type ServerSignInRequest = {
  requestId: string
  claimToken: string
  userCode: string
  verificationUrl: string
}
type DesktopServerSignIn = {
  startServerSignInRequest(
    config: AuthConfig,
    body: Record<string, string>,
    signal: AbortSignal,
    move?: { previousEmail?: string; linkedBotNames?: string[] }
  ): Promise<ServerSignInRequest>
  pollServerSignInRequest(
    config: AuthConfig,
    request: ServerSignInRequest,
    signal: AbortSignal
  ): Promise<{ status: 'approved'; code: string; redirectUri: string } | { status: string }>
  closeServerSignInRequest(config: AuthConfig, request: ServerSignInRequest): Promise<void>
}
type DesktopProbe = {
  probeTopoServerSignIn(config: AuthConfig, clientId: string): Promise<boolean>
}
type HostKey = { publicKey: string }
type DesktopHostKey = {
  loadOrCreateConnectorHostKey(userDataPath: string): Promise<HostKey>
  signConnectorHostProof(
    key: HostKey,
    options: { userId: string; machineId: string; signedAt: number; reset: boolean }
  ): unknown
}

useFreshCloudDatabase()

describe.skipIf(!desktopInstalled)('the desktop client against this cloud', () => {
  let client: DesktopClient
  let pkce: DesktopPkce
  let config: ReturnType<DesktopConfig['getTopoCloudAuthConfig']> | undefined
  let serverSignIn: DesktopServerSignIn
  let probe: DesktopProbe
  let hostKey: DesktopHostKey

  beforeAll(async () => {
    vi.doMock(desktopModule('network/main-session-fetch.ts'), () => ({
      mainSessionFetch: cloudFetch
    }))
    vi.doMock(desktopModule('topo-profiles/cloud-auth/desktop-client-report.ts'), () => ({
      collectAuthorizedDesktopReport: () => null
    }))
    const load = <T>(path: string) => import(/* @vite-ignore */ desktopModule(path)) as Promise<T>
    client = await load('topo-profiles/cloud-auth/profile-cloud-client.ts')
    pkce = await load('topo-profiles/cloud-auth/profile-cloud-pkce.ts')
    serverSignIn = await load('topo-profiles/topo-cloud-server-sign-in-requests.ts')
    probe = await load('topo-profiles/topo-cloud-server-sign-in-probe.ts')
    hostKey = await load('connector-cloud/connector-host-key.ts')
    const configModule = await load<DesktopConfig>('topo-profiles/cloud-auth/profile-cloud-auth-config.ts')
    config = configModule.getTopoCloudAuthConfig(
      { TOPO_CLOUD_API_URL: ORIGIN, TOPO_CLOUD_CLIENT_ID: 'topo-desktop' },
      false,
      false,
      null
    )
  })

  function authConfig() {
    if (!config?.configured) {
      throw new Error('desktop config not loaded')
    }
    return config.config
  }

  /** The browser half: the authorize link the desktop opens, signed up and sent to the loopback. */
  async function browserSignIn(authorizeUrl: string, browser = new TestBrowser()) {
    const toSignIn = location(await browser.get(authorizeUrl))
    const callback = location(
      await browser.postForm('/web/sign-up', {
        email: 'desk@example.test',
        password: 'correct horse battery',
        authorize: toSignIn.searchParams.get('authorize') ?? ''
      })
    )
    return callback
  }

  it('signs in, refreshes, switches org, links a profile, mints a connector token and logs out', async () => {
    const cfg = authConfig()
    const secrets = pkce.createTopoCloudPkceSecrets()
    const redirectUri = 'http://127.0.0.1:48123/auth/callback'
    const authorize = new URL(cfg.authorizeEndpoint)
    for (const [key, value] of Object.entries({
      client_id: cfg.clientId,
      response_type: 'code',
      redirect_uri: redirectUri,
      scope: cfg.scope,
      nonce: secrets.nonce,
      state: secrets.state,
      code_challenge: secrets.codeChallenge,
      code_challenge_method: 'S256',
      local_profile_id: 'profile-a'
    })) {
      authorize.searchParams.set(key, value)
    }
    const callback = await browserSignIn(authorize.toString())
    expect(callback.searchParams.get('state')).toBe(secrets.state)

    const machineId = 'install_0123456789abcdef'
    const exchanged = await client.exchangeTopoCloudAuthCode(cfg, {
      code: callback.searchParams.get('code') ?? '',
      codeVerifier: secrets.codeVerifier,
      nonce: secrets.nonce,
      redirectUri,
      state: secrets.state,
      localProfileId: 'profile-a',
      machineId
    })
    expect(exchanged.cloud.email).toBe('desk@example.test')
    expect(exchanged.capabilities.flags['connector.hostKey']).toBe(true)
    expect(exchanged.wakeToken).toBeUndefined()

    const session: SessionTokens = exchanged
    const capabilities = await client.refreshTopoCloudCapabilities(cfg, session)
    expect(capabilities.cloud?.userId).toBe(exchanged.cloud.userId)
    expect(capabilities.organizations?.[0]?.name).toBe('Personal')

    const refreshed = await client.refreshTopoCloudSession(cfg, session, machineId)
    expect(refreshed.refreshToken).not.toBe(exchanged.refreshToken)
    const fresh: SessionTokens = refreshed

    const orgId = exchanged.cloud.activeOrgId ?? ''
    expect((await client.selectTopoCloudOrg(cfg, fresh, orgId)).cloud.activeOrgId).toBe(orgId)
    expect(
      (await client.createTopoCloudProfile(cfg, fresh, { orgId, name: 'Trabajo' })).refreshToken
    ).toBe(refreshed.refreshToken)
    await expect(client.selectTopoCloudOrg(cfg, fresh, 'org_other')).rejects.toMatchObject({
      statusCode: 403,
      errorCode: 'org_not_found'
    })

    const key = await hostKey.loadOrCreateConnectorHostKey(
      await mkdtemp(join(tmpdir(), 'topo-host-key-'))
    )
    const mintResponse = await cloudFetch(cfg.connectorTokenEndpoint, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${refreshed.accessToken}`
      },
      body: JSON.stringify({
        machineId,
        hostKey: hostKey.signConnectorHostProof(key, {
          userId: exchanged.cloud.userId,
          machineId,
          signedAt: Date.now(),
          reset: false
        })
      })
    })
    expect(mintResponse.status).toBe(200)
    const minted = (await mintResponse.json()) as { connectorToken: string }
    expect(await resolveConnectorToken(minted.connectorToken)).toEqual({
      userId: exchanged.cloud.userId,
      machineId,
      hostKeyVerified: true
    })

    await client.revokeTopoCloudSession(cfg, fresh)
    await expect(client.refreshTopoCloudSession(cfg, fresh)).rejects.toMatchObject({
      statusCode: 401,
      errorCode: 'invalid_refresh_token'
    })
  })

  it('runs the headless server sign-in the way the host does', async () => {
    const cfg = authConfig()
    expect(await probe.probeTopoServerSignIn(cfg, 'orca-server')).toBe(true)
    expect(await probe.probeTopoServerSignIn(cfg, 'nobody')).toBe(false)

    const secrets = pkce.createTopoCloudPkceSecrets()
    const request = await serverSignIn.startServerSignInRequest(
      cfg,
      {
        clientId: 'orca-server',
        codeChallenge: secrets.codeChallenge,
        codeChallengeMethod: 'S256',
        state: secrets.state,
        nonce: secrets.nonce,
        scope: cfg.scope,
        machineLabel: 'mac-mini',
        machinePlatform: 'macos',
        localProfileId: 'profile-server'
      },
      AbortSignal.timeout(5_000),
      { previousEmail: 'old@example.test', linkedBotNames: ['Ops'] }
    )
    expect(new URL(request.verificationUrl).origin).toBe(ORIGIN)

    const browser = new TestBrowser()
    await browserSignIn(
      `${ORIGIN}/v1/desktop/auth/authorize?${new URLSearchParams({
        client_id: 'topo-desktop',
        response_type: 'code',
        redirect_uri: 'http://127.0.0.1:1/auth/callback',
        nonce: 'n',
        state: 's',
        code_challenge: secrets.codeChallenge,
        code_challenge_method: 'S256',
        local_profile_id: 'p'
      })}`,
      browser
    )
    await browser.postForm('/web/server-sign-in', {
      user_code: request.userCode,
      decision: 'approve'
    })
    const result = await serverSignIn.pollServerSignInRequest(cfg, request, AbortSignal.timeout(5_000))
    expect(result.status).toBe('approved')
    if (!('code' in result)) {
      return
    }
    const session = await client.exchangeTopoCloudAuthCode(cfg, {
      code: result.code,
      codeVerifier: secrets.codeVerifier,
      nonce: secrets.nonce,
      redirectUri: result.redirectUri,
      state: secrets.state,
      localProfileId: 'profile-server'
    })
    expect(session.cloud.email).toBe('desk@example.test')
    await serverSignIn.closeServerSignInRequest(cfg, request)
  })
})
