import nacl from 'tweetnacl'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  getTopoCloudAuthConfig,
  type TopoCloudAuthConfig
} from '../../../topo-profiles/cloud-auth/profile-cloud-auth-config'
import { deriveRelayHostId } from '../director/relay-http-client'
import { relayAuthContextReader } from './relay-auth-context'

const state = vi.hoisted(() => ({ entitled: true, signedIn: true }))

vi.mock('../../../topo-profiles/profile-index-store', () => ({
  ensureActiveTopoProfile: () => ({
    profile: {
      id: 'local-1',
      cloud: state.signedIn
        ? { userId: 'user-ana', cloudProfileId: 'cp_ana', activeOrgId: 'org-1' }
        : undefined
    }
  })
}))

vi.mock('../../../topo-profiles/cloud-session/profile-cloud-session-refresh', () => ({
  readFreshTopoCloudSession: async () => ({
    status: 'found',
    session: {
      accessToken: 'tca_session',
      capabilities: { flags: { 'relay.use': state.entitled } }
    }
  })
}))

const pair = nacl.box.keyPair()
const keypair = {
  publicKey: pair.publicKey,
  secretKey: pair.secretKey,
  publicKeyB64: Buffer.from(pair.publicKey).toString('base64')
}
const hostKeyContext = {
  identity: {
    userId: `host:${deriveRelayHostId(pair.publicKey)}`,
    profileId: 'solo',
    organizationId: ''
  },
  accessToken: '',
  relayEntitled: true
}

function read(relayAuthMode: TopoCloudAuthConfig['relayAuthMode']) {
  const result = getTopoCloudAuthConfig(
    { TOPO_CLOUD_API_URL: 'https://cloud.test', TOPO_RELAY_AUTH: relayAuthMode },
    true,
    false
  )
  if (!result.configured) {
    throw new Error('auth config not configured')
  }
  return relayAuthContextReader({ authConfig: result.config, userDataPath: '/unused' }, keypair)()
}

beforeEach(() => {
  state.entitled = true
  state.signedIn = true
})

describe('relayAuthContextReader', () => {
  it('auto uses an entitled Topo Cloud session', async () => {
    expect(await read('auto')).toEqual({
      identity: { userId: 'user-ana', profileId: 'cp_ana', organizationId: 'org-1' },
      accessToken: 'tca_session',
      relayEntitled: true
    })
  })

  it('auto falls back to the host key when signed out or not entitled', async () => {
    state.entitled = false
    expect(await read('auto')).toEqual(hostKeyContext)
    state.signedIn = false
    expect(await read('auto')).toEqual(hostKeyContext)
  })

  it('cloud-session never falls back, and host-key never reads the session', async () => {
    state.signedIn = false
    expect(await read('cloud-session')).toBeNull()
    state.signedIn = true
    expect(await read('host-key')).toEqual(hostKeyContext)
  })
})
