import { describe, expect, it } from 'vitest'
import type { MobileRelayHost } from '../../../src/shared/remote-runtime/relay/mobile-relay-hosts-contract'
import { homeRelayedServers, type HomeRelayingDesktop } from './home-relayed-servers'

const mini: MobileRelayHost = {
  hostId: 'runtime:mini',
  label: 'Topoductor',
  health: 'available',
  relay: 'ready',
  installationId: 'install-mini'
}
const wsl: MobileRelayHost = {
  hostId: 'runtime:wsl',
  label: 'Ubuntu',
  health: 'available',
  relay: 'ready',
  wsl: { distro: 'Ubuntu' }
}
const desktop = (overrides: Partial<HomeRelayingDesktop> = {}): HomeRelayingDesktop => ({
  hostId: 'macbook',
  name: 'MacBook',
  live: true,
  servers: [mini],
  ...overrides
})
const noDirect = () => new Set<string>()

describe('homeRelayedServers', () => {
  it('lists a relayed server as its own row through its desktop', () => {
    expect(homeRelayedServers([desktop()], noDirect)).toEqual([
      {
        key: 'install-mini',
        hostId: 'runtime:mini',
        label: 'Topoductor',
        desktopHostId: 'macbook',
        desktopName: 'MacBook',
        status: 'available'
      }
    ])
  })

  it('leaves out WSL hosts and servers this phone pairs with directly', () => {
    const rows = homeRelayedServers([desktop({ servers: [mini, wsl] })], (via) =>
      via === 'macbook' ? new Set(['install-mini']) : new Set()
    )
    expect(rows).toEqual([])
  })

  it('lists a server two desktops relay once, through the one that reaches it', () => {
    const rows = homeRelayedServers(
      [
        desktop({ live: false }),
        desktop({ hostId: 'imac', name: 'iMac', servers: [{ ...mini, hostId: 'runtime:m2' }] })
      ],
      noDirect
    )
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ desktopHostId: 'imac', status: 'available' })
  })

  it('keeps the first desktop on a tie', () => {
    const rows = homeRelayedServers(
      [desktop(), desktop({ hostId: 'imac', name: 'iMac' })],
      noDirect
    )
    expect(rows.map((row) => row.desktopHostId)).toEqual(['macbook'])
  })

  it('reads each status from the desktop and the relay', () => {
    const status = (host: Partial<MobileRelayHost>, live = true) =>
      homeRelayedServers([desktop({ live, servers: [{ ...mini, ...host }] })], noDirect)[0]?.status
    expect(status({}, false)).toBe('offline')
    expect(status({ relay: 'update-needed' })).toBe('update-needed')
    expect(status({ relay: 'unavailable' })).toBe('offline')
    expect(status({ health: 'waking' })).toBe('connecting')
    expect(status({ health: 'error' })).toBe('offline')
  })
})
