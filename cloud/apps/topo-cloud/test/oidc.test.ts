import { createPublicKey, generateKeyPairSync, verify } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { CLOUD_ORIGIN, cloudFetch, freshCloudDatabasePerTest } from './cloud-test-server'
import { desktopPkce, exchangeCode, signUpThroughDesktop, TestBrowser } from './browser-session'

freshCloudDatabasePerTest()

beforeEach(() => {
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
  process.env.TOPO_CLOUD_OIDC_PRIVATE_KEY = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString()
})
afterEach(() => {
  delete process.env.TOPO_CLOUD_OIDC_PRIVATE_KEY
})

describe('OIDC issuer', () => {
  it('publishes discovery and keys, and mints a token they verify', async () => {
    const config = (await (await cloudFetch(`${CLOUD_ORIGIN}/oidc/.well-known/openid-configuration`)).json()) as {
      issuer: string
      jwks_uri: string
    }
    expect(config.issuer).toBe(`${CLOUD_ORIGIN}/oidc`)
    const { keys } = (await (await cloudFetch(config.jwks_uri)).json()) as { keys: Record<string, string>[] }

    const pkce = desktopPkce()
    const code = await signUpThroughDesktop(new TestBrowser(), pkce)
    const accessToken = String((await exchangeCode(code, pkce)).json.accessToken)
    const minted = await cloudFetch(`${CLOUD_ORIGIN}/v1/oidc/token`, {
      method: 'POST',
      headers: { authorization: `Bearer ${accessToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({ projectId: 'p1', principalKind: 'bot', principalId: 'b1' })
    })
    expect(minted.status).toBe(200)
    const { token } = (await minted.json()) as { token: string }
    const [header, payload, signature] = token.split('.') as [string, string, string]
    const key = createPublicKey({ key: keys[0]!, format: 'jwk' })
    expect(verify('RSA-SHA256', Buffer.from(`${header}.${payload}`), key, Buffer.from(signature, 'base64url'))).toBe(true)
    const claims = JSON.parse(Buffer.from(payload, 'base64url').toString())
    expect(claims).toMatchObject({ iss: config.issuer, aud: 'sts.amazonaws.com', project_id: 'p1' })
    expect(claims.sub).toMatch(/^org:.+:project:p1:principal:bot:b1$/)
  })

  it('refuses to mint without a desktop session', async () => {
    const response = await cloudFetch(`${CLOUD_ORIGIN}/v1/oidc/token`, { method: 'POST', body: '{}' })
    expect(response.status).toBe(401)
  })
})
