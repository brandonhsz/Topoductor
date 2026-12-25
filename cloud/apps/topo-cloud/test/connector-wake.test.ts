import { createHash, createHmac, createPublicKey, generateKeyPairSync, verify } from 'node:crypto'
import {
  CONNECTOR_WAKE_FEATURE,
  ConnectorWakeAdminRequestSchema,
  ConnectorWakeHostIdSchema
} from '@topo-cloud/connector-contract'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  connectorWakeOffer,
  mintConnectorWakeToken,
  wakeConnectorHosts
} from '../src/connector/connector-wake'
import { relayJsonWebKeySet } from '../src/relay/relay-tokens'
import { freshCloudDatabasePerTest } from './cloud-test-server'
import { ConnectorHost, setConnectorTestEnv } from './connector-host'
import {
  desktopPkce,
  exchangeCode,
  MACHINE_ID,
  postJson,
  signUpThroughDesktop,
  TestBrowser
} from './browser-session'

freshCloudDatabasePerTest()

const ADMIN_KEY = 'k'.repeat(40)
const signingKey = generateKeyPairSync('ec', { namedCurve: 'P-256' })
  .privateKey.export({ format: 'pem', type: 'pkcs8' })
  .toString()

const NO_ENV: NodeJS.ProcessEnv = { NODE_ENV: 'test' }
const wakeEnv = {
  NODE_ENV: 'test',
  TOPO_RELAY_SIGNING_KEY: signingKey,
  TOPO_CONNECTOR_WAKE_URL: 'wss://wake.example.test/v1/connector/wake',
  TOPO_CONNECTOR_WAKE_ADMIN_KEY: ADMIN_KEY
} satisfies NodeJS.ProcessEnv

function decode(segment: string | undefined): Record<string, unknown> {
  return JSON.parse(Buffer.from(segment ?? '', 'base64url').toString()) as Record<string, unknown>
}

beforeEach(setConnectorTestEnv)

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

describe('connector wake', () => {
  it('offers the channel only when configured and only to a machine that lists it', () => {
    expect(connectorWakeOffer([CONNECTOR_WAKE_FEATURE], NO_ENV)).toBeUndefined()
    expect(connectorWakeOffer(['trigger'], wakeEnv)).toBeUndefined()
    expect(connectorWakeOffer([CONNECTOR_WAKE_FEATURE], wakeEnv)).toEqual({
      wakeUrl: wakeEnv.TOPO_CONNECTOR_WAKE_URL,
      safetyPollMs: 180_000
    })
    // A short admin key or a plain ws:// to another host is never offered.
    expect(
      connectorWakeOffer([CONNECTOR_WAKE_FEATURE], { ...wakeEnv, TOPO_CONNECTOR_WAKE_ADMIN_KEY: 'short' })
    ).toBeUndefined()
    expect(
      connectorWakeOffer([CONNECTOR_WAKE_FEATURE], {
        ...wakeEnv,
        TOPO_CONNECTOR_WAKE_URL: 'ws://wake.example.test/v1/connector/wake'
      })
    ).toBeUndefined()
  })

  it('mints a wake token the relay key set verifies, for the Worker host id', () => {
    const now = Date.now()
    const minted = mintConnectorWakeToken('user_1', MACHINE_ID, now, wakeEnv)
    const [header, payload, signature = ''] = minted?.token.split('.') ?? []
    const [jwk] = relayJsonWebKeySet(wakeEnv).keys
    expect(decode(header)).toMatchObject({ alg: 'ES256', kid: jwk?.kid })
    const claims = decode(payload)
    expect(claims).toMatchObject({
      iss: 'topo-cloud-connector-wake',
      aud: 'topo-connector-wake',
      purpose: 'connector-wake',
      sub: 'user_1',
      mid: MACHINE_ID
    })
    expect(minted?.expiresAt).toBe(Number(claims.exp) * 1000)
    expect(ConnectorWakeHostIdSchema.safeParse(`${claims.sub}:${claims.mid}`).success).toBe(true)
    const publicKey = createPublicKey({ key: jwk as never, format: 'jwk' })
    expect(
      verify(
        'sha256',
        Buffer.from(`${header}.${payload}`),
        { key: publicKey, dsaEncoding: 'ieee-p1363' },
        Buffer.from(signature, 'base64url')
      )
    ).toBe(true)
    expect(mintConnectorWakeToken('user_1', MACHINE_ID, now, NO_ENV)).toBeUndefined()
  })

  it('hands the wake token out with the connector token and offers the socket in the hello', async () => {
    for (const [name, value] of Object.entries(wakeEnv)) {
      if (name !== 'NODE_ENV') {
        vi.stubEnv(name, value)
      }
    }
    const pkce = desktopPkce()
    const session = (
      await exchangeCode(await signUpThroughDesktop(new TestBrowser(), pkce), pkce)
    ).json
    const minted = await postJson(
      '/v1/desktop/auth/connector-token',
      { machineId: MACHINE_ID },
      String(session.accessToken)
    )
    expect(minted.json.wakeToken).toEqual({ token: expect.any(String), expiresAt: expect.any(Number) })
    const host = new ConnectorHost(
      String(minted.json.connectorToken),
      String((session.cloud as { userId: string }).userId),
      MACHINE_ID
    )
    const listed = await host.hello({ features: ['trigger', CONNECTOR_WAKE_FEATURE] })
    expect(listed.json.wake).toEqual({ wakeUrl: wakeEnv.TOPO_CONNECTOR_WAKE_URL, safetyPollMs: 180_000 })
    expect((await host.hello()).json.wake).toBeUndefined()
    // On the wake channel an empty poll answers at once with no pause: the socket says when to poll.
    await host.hello({ features: ['trigger', CONNECTOR_WAKE_FEATURE] })
    await host.poll()
    const woken = await host.poll({ holdMs: 2000 })
    expect(woken.json.control).toBeUndefined()
    expect((await host.poll()).json.control).toEqual({ pausedForMs: 5000 })
  })

  it('posts a signed admin wake for the hosts, and never throws', async () => {
    const calls: { url: string; init: RequestInit }[] = []
    const fetcher = (async (url: URL, init: RequestInit) => {
      calls.push({ url: String(url), init })
      return new Response(JSON.stringify({ delivered: 1, noSocket: 0, error: 0 }))
    }) as unknown as typeof fetch
    const now = Date.now()
    await wakeConnectorHosts(
      [
        { userId: 'user_1', machineId: MACHINE_ID },
        { userId: 'user_1', machineId: MACHINE_ID }
      ],
      undefined,
      wakeEnv,
      fetcher,
      now
    )
    expect(calls).toHaveLength(1)
    const [call] = calls
    expect(call?.url).toBe('https://wake.example.test/__admin/wake')
    const body = String(call?.init.body)
    expect(ConnectorWakeAdminRequestSchema.parse(JSON.parse(body))).toEqual({
      hosts: [`user_1:${MACHINE_ID}`]
    })
    const token = String(new Headers(call?.init.headers).get('authorization')).slice('Bearer '.length)
    const [header, payload, signature] = token.split('.')
    expect(signature).toBe(
      createHmac('sha256', ADMIN_KEY).update(`${header}.${payload}`).digest('base64url')
    )
    expect(decode(payload)).toEqual({
      iss: 'topo-cloud',
      aud: 'topo-connector-wake-admin',
      purpose: 'connector-wake-admin',
      op: 'wake',
      bodySha256: createHash('sha256').update(body).digest('base64url'),
      iat: Math.floor(now / 1000)
    })

    const failing = (async () => {
      throw new Error('offline')
    }) as unknown as typeof fetch
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    await expect(
      wakeConnectorHosts([{ userId: 'user_1', machineId: MACHINE_ID }], undefined, wakeEnv, failing)
    ).resolves.toBeUndefined()
    warn.mockRestore()
    const unused = vi.fn()
    await wakeConnectorHosts([{ userId: 'user_1', machineId: MACHINE_ID }], undefined, NO_ENV, unused)
    expect(unused).not.toHaveBeenCalled()
  })
})
