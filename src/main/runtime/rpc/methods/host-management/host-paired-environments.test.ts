import { describe, expect, it } from 'vitest'
import {
  createEnvironmentFromPairingOffer,
  type KnownRuntimeEnvironment
} from '../../../../../shared/remote-runtime/host-catalog/runtime-environments'
import { describePairedEnvironments } from './host-paired-environments'

function environment(
  id: string,
  overrides: Partial<KnownRuntimeEnvironment> = {}
): KnownRuntimeEnvironment {
  return {
    ...createEnvironmentFromPairingOffer({
      id,
      name: `Server ${id}`,
      now: 1,
      runtimeId: `runtime-${id}`,
      offer: {
        v: 2,
        endpoint: 'ws://10.0.0.4:6768',
        deviceToken: 'device-token',
        publicKeyB64: Buffer.from(new Uint8Array(32).fill(1)).toString('base64')
      }
    }),
    ...overrides
  }
}

describe('describePairedEnvironments', () => {
  it('reports identities without endpoints or credentials', () => {
    const result = describePairedEnvironments([environment('a')])
    expect(result.environments).toEqual([
      {
        id: 'a',
        name: 'Server a',
        runtimeId: 'runtime-a',
        hostKeyFingerprint: expect.stringMatching(/^[0-9a-f]{32}$/)
      }
    ])
    expect(JSON.stringify(result)).not.toContain('device-token')
    expect(JSON.stringify(result)).not.toContain('10.0.0.4')
  })

  it('omits recipe VMs, which are not machines the user paired', () => {
    const result = describePairedEnvironments([
      environment('a'),
      environment('vm', { source: 'ephemeral-vm' })
    ])
    expect(result.environments.map((entry) => entry.id)).toEqual(['a'])
  })
})
