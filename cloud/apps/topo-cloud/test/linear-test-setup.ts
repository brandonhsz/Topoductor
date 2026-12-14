import { randomBytes } from 'node:crypto'
import { createConnectLoginKey } from '@topo-cloud/connector-contract'
import { expect } from 'vitest'
import { CLOUD_ORIGIN, cloudFetch } from './cloud-test-server'
import { ConnectorHost, testBot } from './connector-host'
import type { FakeLinear, FakeLinearUser } from './fake-linear'

export const LOOPBACK_PORT = 49_152

/** Follows the cloud's redirects through the fake Linear's authorize pages to the loopback. */
export async function walkConnectTrip(
  fake: FakeLinear,
  authorizeUrl: string,
  person: FakeLinearUser,
  options: { installAs?: 'app' | 'deny' } = {}
): Promise<{ final: URL | null; page: Response | null }> {
  let response = await cloudFetch(fake.approve(authorizeUrl, person))
  let location = response.headers.get('location')
  if (location?.startsWith('https://linear.app/oauth/authorize')) {
    const back = options.installAs === 'deny' ? fake.deny(location) : fake.approve(location, 'app')
    response = await cloudFetch(back)
    location = response.headers.get('location')
  }
  return location ? { final: new URL(location), page: null } : { final: null, page: response }
}

/** Connects the host's account as `person` in Linear, installing Topo when they are an admin. */
export async function connectLinear(
  host: ConnectorHost,
  fake: FakeLinear,
  person: FakeLinearUser,
  options: { loginKey?: boolean; installAs?: 'app' | 'deny' } = {}
) {
  const nonce = randomBytes(32).toString('base64url')
  const loginKey = options.loginKey ? createConnectLoginKey() : null
  const started = await host.call('POST', '/v1/connector/linear/connect', {
    v: 1,
    loopbackPort: LOOPBACK_PORT,
    loopbackNonce: nonce,
    ...(loginKey ? { loginKey: loginKey.publicKey } : {})
  })
  expect(started.status).toBe(200)
  const { final } = await walkConnectTrip(fake, String(started.json.authorizeUrl), person, options)
  expect(final?.origin).toBe(`http://127.0.0.1:${LOOPBACK_PORT}`)
  expect(final?.searchParams.get('n')).toBe(nonce)
  const result = final!.searchParams.get('r')!
  const redeemed = await host.call('POST', '/v1/connector/linear/connect/redeem', { v: 1, result })
  return { redeemed, result, loginKey }
}

export function linearBot(fake: FakeLinear, overrides: Record<string, unknown> = {}, members: string[] = []) {
  return testBot('bot-1', {
    name: 'Reviewer',
    handle: 'reviewer',
    sharedAppWorkspaces: [{ source: 'linear', workspaceId: fake.org.id, members }],
    ...overrides
  })
}

export function linearRule(overrides: Record<string, unknown> = {}) {
  return {
    id: 'linear-rule-1',
    automationId: 'auto-linear',
    botId: 'bot-1',
    source: 'linear',
    event: 'issue_moved',
    graceMinutes: 60,
    ...overrides
  }
}

/** An installed workspace, its admin's account linked on a host whose hello turns `bot` on there. */
export async function installedWorkspace(fake: FakeLinear) {
  const owner = fake.person({ name: 'Olive Owner', displayName: 'olive', admin: true })
  const host = await ConnectorHost.signIn()
  await connectLinear(host, fake, owner)
  return { host, owner }
}

export { CLOUD_ORIGIN }
