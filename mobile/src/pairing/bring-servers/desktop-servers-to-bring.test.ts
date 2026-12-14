import { describe, expect, it } from 'vitest'
import type { MobileRelayHost } from '../../../../src/shared/remote-runtime/relay/mobile-relay-hosts-contract'
import { selectDesktopServersToBring, serverToBringKey } from './desktop-servers-to-bring'

const server = (overrides: Partial<MobileRelayHost> = {}): MobileRelayHost => ({
  hostId: 'runtime:mini',
  label: 'Topoductor',
  health: 'available',
  relay: 'ready',
  installationId: 'install-mini',
  ...overrides
})
const none = { direct: new Set<string>(), offered: new Set<string>() }

describe('selectDesktopServersToBring', () => {
  it('offers a relay-ready server with its identity', () => {
    expect(selectDesktopServersToBring([server()], none)).toEqual([
      { hostId: 'runtime:mini', label: 'Topoductor', installationId: 'install-mini' }
    ])
  })

  it('leaves out WSL hosts, servers the desktop cannot relay now, and offline ones', () => {
    const hosts = [
      server({ hostId: 'runtime:wsl', installationId: 'w', wsl: { distro: 'Ubuntu' } }),
      server({ hostId: 'runtime:old', installationId: 'o', relay: 'update-needed' }),
      server({ hostId: 'runtime:gone', installationId: 'g', relay: 'unavailable' }),
      server({ hostId: 'runtime:off', installationId: 'f', health: 'disconnected' })
    ]
    expect(selectDesktopServersToBring(hosts, none)).toEqual([])
  })

  it('skips servers paired directly and ones already offered for this desktop', () => {
    const hosts = [
      server(),
      server({ hostId: 'runtime:vm', label: 'VM', installationId: 'install-vm' }),
      server({ hostId: 'runtime:box', label: 'Box', installationId: undefined })
    ]
    const picked = selectDesktopServersToBring(hosts, {
      direct: new Set(['install-mini']),
      offered: new Set(['runtime:box'])
    })
    expect(picked.map((entry) => entry.label)).toEqual(['VM'])
  })

  it('lists a server once when the desktop lists two copies of one store', () => {
    const hosts = [server(), server({ hostId: 'runtime:mini-2' })]
    expect(selectDesktopServersToBring(hosts, none)).toHaveLength(1)
  })

  it('keys by installation when known, else by host id', () => {
    expect(serverToBringKey(server())).toBe('install-mini')
    expect(serverToBringKey(server({ installationId: undefined }))).toBe('runtime:mini')
  })
})
