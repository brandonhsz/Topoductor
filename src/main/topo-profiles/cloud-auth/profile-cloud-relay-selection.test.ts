import { describe, expect, it } from 'vitest'
import { getTopoCloudAuthConfig, resolveRelay } from './profile-cloud-auth-config'

const SOLO = 'https://relay-solo.example.workers.dev'

describe('relay selection', () => {
  it('uses Topo Cloud’s relay with the account session by default', () => {
    const result = getTopoCloudAuthConfig({}, true, false)
    expect(result.configured && result.config).toMatchObject({
      relayDirectorUrl: 'https://topo-cloud.vercel.app',
      relayAuthMode: 'cloud-session'
    })
  })

  it('uses a build’s self-hosted relay with the account session, else the host key', () => {
    expect(resolveRelay({}, false, `${SOLO}/`)).toEqual({
      relayDirectorUrl: SOLO,
      relayAuthMode: 'auto'
    })
  })

  it('lets TOPO_RELAY_AUTH pin one auth mode for the build relay', () => {
    expect(resolveRelay({ TOPO_RELAY_AUTH: 'host-key' }, false, SOLO).relayAuthMode).toBe(
      'host-key'
    )
    expect(resolveRelay({ TOPO_RELAY_AUTH: 'cloud-session' }, false, SOLO).relayAuthMode).toBe(
      'cloud-session'
    )
    expect(resolveRelay({ TOPO_RELAY_AUTH: 'nonsense' }, false, SOLO).relayAuthMode).toBe('auto')
  })

  it('lets TOPO_RELAY_URL replace the build relay, with the auth it names', () => {
    expect(resolveRelay({ TOPO_RELAY_URL: 'https://relay.staging.invalid' }, false, SOLO)).toEqual({
      relayDirectorUrl: 'https://relay.staging.invalid',
      relayAuthMode: 'cloud-session'
    })
    expect(
      resolveRelay({ TOPO_RELAY_URL: 'http://127.0.0.1:8789', TOPO_RELAY_AUTH: 'host-key' }, true)
    ).toEqual({ relayDirectorUrl: 'http://127.0.0.1:8789', relayAuthMode: 'host-key' })
  })

  it('ignores a build relay that is not an https origin', () => {
    expect(resolveRelay({}, false, 'http://relay.invalid').relayAuthMode).toBe('cloud-session')
  })
})
