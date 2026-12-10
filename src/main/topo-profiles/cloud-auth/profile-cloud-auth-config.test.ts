import { afterEach, describe, expect, it } from 'vitest'
import { installFakeAppEnvironment } from '../../../../config/scripts/test-runtime/environment/vitest-host-ports-setup'
import { hasAppEnvironment } from '../../../shared/app-lifecycle/app-environment'
import {
  allowsPlaintextTopoCloudSession,
  getTopoCloudAuthConfig,
  getTopoPushGatewayUrl,
  isTopoCloudDevAuthEnabled
} from './profile-cloud-auth-config'

const DEV_OVERRIDES = {
  TOPO_CLOUD_API_URL: 'http://127.0.0.1:8787',
  TOPO_CLOUD_CLIENT_ID: 'local-client',
  TOPO_CLOUD_DEV_AUTH: '1',
  TOPO_CLOUD_ALLOW_PLAINTEXT_SESSION: '1'
}

describe('Topo cloud auth config read from the installed app environment', () => {
  afterEach(() => installFakeAppEnvironment())

  it('refuses dev auth, plaintext sessions and HTTP endpoints in a packaged host', () => {
    installFakeAppEnvironment({ isPackaged: () => true })

    expect(isTopoCloudDevAuthEnabled(DEV_OVERRIDES)).toBe(false)
    expect(allowsPlaintextTopoCloudSession(DEV_OVERRIDES)).toBe(false)
    expect(getTopoCloudAuthConfig(DEV_OVERRIDES)).toEqual({
      configured: false,
      setupMessage: 'Topo Cloud sign-in is not configured for this build.'
    })
    expect(getTopoPushGatewayUrl({ TOPO_PUSH_GATEWAY_URL: 'http://127.0.0.1:9000' })).toBe(
      'https://topo-cloud.vercel.app'
    )
    expect(getTopoCloudAuthConfig({})).toMatchObject({
      configured: true,
      config: { apiBaseUrl: 'https://topo-cloud.vercel.app', clientId: 'topo-desktop' }
    })
  })

  it('allows the dev overrides in an unpackaged host', () => {
    installFakeAppEnvironment({ isPackaged: () => false })

    expect(isTopoCloudDevAuthEnabled(DEV_OVERRIDES)).toBe(true)
    expect(allowsPlaintextTopoCloudSession(DEV_OVERRIDES)).toBe(true)
    expect(getTopoCloudAuthConfig(DEV_OVERRIDES)).toMatchObject({
      configured: true,
      config: { apiBaseUrl: 'http://127.0.0.1:8787', clientId: 'local-client' }
    })
    expect(getTopoCloudAuthConfig({})).toMatchObject({ configured: false })
  })

  it('ignores TOPO_CLOUD_* env overrides in a packaged managed host', () => {
    installFakeAppEnvironment({ isPackaged: () => true })

    expect(
      getTopoCloudAuthConfig(
        {
          TOPO_CLOUD_API_URL: 'https://spoofed.example.com',
          TOPO_CLOUD_CLIENT_ID: 'spoofed-client'
        },
        true,
        true
      )
    ).toMatchObject({
      configured: true,
      config: {
        apiBaseUrl: 'https://topo-cloud.vercel.app',
        authorizeEndpoint: 'https://topo-cloud.vercel.app/v1/desktop/auth/authorize',
        clientId: 'topo-desktop'
      }
    })
  })

  it('reads as unpackaged when no app environment is installed, as a bare Node import did', () => {
    // Test setup installs a fake environment, and there is no uninstall API.
    Reflect.deleteProperty(globalThis, Symbol.for('topo.host.appEnvironment'))
    expect(hasAppEnvironment()).toBe(false)

    expect(isTopoCloudDevAuthEnabled(DEV_OVERRIDES)).toBe(true)
    expect(getTopoCloudAuthConfig({})).toMatchObject({ configured: false })
  })

  it('uses a builder-baked self-hosted cloud as the packaged default only', () => {
    const baked = 'https://cloud.example.test'
    expect(getTopoCloudAuthConfig({}, true, false, baked)).toMatchObject({
      configured: true,
      config: {
        apiBaseUrl: baked,
        authorizeEndpoint: `${baked}/v1/desktop/auth/authorize`,
        connectorTokenEndpoint: `${baked}/v1/desktop/auth/connector-token`,
        clientId: 'topo-desktop'
      }
    })
    expect(
      getTopoCloudAuthConfig({ TOPO_CLOUD_API_URL: 'https://env.example.test' }, true, false, baked)
    ).toMatchObject({ config: { apiBaseUrl: 'https://env.example.test' } })
    expect(getTopoCloudAuthConfig({}, true, true, baked)).toMatchObject({
      config: { apiBaseUrl: baked }
    })
    expect(getTopoCloudAuthConfig({}, false, false, baked)).toMatchObject({ configured: false })
  })

  it('keeps Topo Cloud when the baked URL is unset or not https', () => {
    for (const baked of [null, 'http://cloud.example.test']) {
      expect(getTopoCloudAuthConfig({}, true, false, baked)).toMatchObject({
        config: { apiBaseUrl: 'https://topo-cloud.vercel.app' }
      })
    }
  })
})
