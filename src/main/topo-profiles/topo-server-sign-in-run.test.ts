import { describe, expect, it } from 'vitest'
import { serverSignInClientId } from './topo-server-sign-in-run'

describe('serverSignInClientId', () => {
  it("defaults to the server client Orca's cloud registers", () => {
    expect(serverSignInClientId({})).toBe('orca-server')
  })

  it('honors TOPO_CLOUD_SERVER_CLIENT_ID', () => {
    expect(serverSignInClientId({ TOPO_CLOUD_SERVER_CLIENT_ID: ' self-hosted ' })).toBe(
      'self-hosted'
    )
  })
})
