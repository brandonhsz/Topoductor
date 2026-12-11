import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { DeviceRegistry } from './device-registry'
import { DEVICE_REGISTRY_FILENAME } from './mobile-pairing-files'
import { pairedCallerScopeOf } from './runtime-access-lineage'

let dir: string

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'topo-runtime-access-'))
})

afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

function pairedLink(registry: DeviceRegistry, access: 'full' | 'limited') {
  const link = registry.addDevice('Laptop', 'runtime', 'network', [], { access })
  registry.updateLastSeen(link.deviceId)
  const fork = registry.forkDeviceKey(
    link.deviceId,
    Buffer.alloc(32, 1).toString('base64'),
    'Migrated installation'
  )
  const [phone] = registry.upsertDelegatedMobileDevices(fork, [{ phoneKey: 'p', name: 'Pixel' }])
  return { link, fork, phone }
}

const scopeOf = (registry: DeviceRegistry, deviceId: string) =>
  pairedCallerScopeOf(registry.getDevice(deviceId)!, registry.listDevices())

describe('runtime access on pairing rows', () => {
  it('treats grants minted before access modes as full access', () => {
    const registry = new DeviceRegistry(dir)
    const link = registry.addDevice('Older link', 'runtime')
    const path = join(dir, DEVICE_REGISTRY_FILENAME)
    const rows: Record<string, unknown>[] = JSON.parse(readFileSync(path, 'utf8'))
    expect(rows[0]).not.toHaveProperty('access')
    writeFileSync(path, JSON.stringify(rows))

    const reloaded = new DeviceRegistry(dir)
    expect(scopeOf(reloaded, link.deviceId)).toEqual({ kind: 'runtime-paired', grants: [] })
  })

  it('keeps a limited link limited across restart, through its installations and phones', () => {
    const { link, fork, phone } = pairedLink(new DeviceRegistry(dir), 'limited')
    const reloaded = new DeviceRegistry(dir)
    for (const deviceId of [link.deviceId, fork.deviceId, phone.deviceId]) {
      expect(scopeOf(reloaded, deviceId)).toMatchObject({
        limited: { ownerDeviceIds: expect.arrayContaining([link.deviceId, fork.deviceId]) }
      })
    }
  })

  it('fails closed on an unreadable access value', () => {
    const registry = new DeviceRegistry(dir)
    const link = registry.addDevice('Edited', 'runtime')
    const path = join(dir, DEVICE_REGISTRY_FILENAME)
    const rows: Record<string, unknown>[] = JSON.parse(readFileSync(path, 'utf8'))
    writeFileSync(path, JSON.stringify(rows.map((row) => ({ ...row, access: 'read-only?' }))))
    expect(scopeOf(new DeviceRegistry(dir), link.deviceId)).toHaveProperty('limited')
  })

  it('lets the host owner narrow or widen a link and everything derived from it', () => {
    const registry = new DeviceRegistry(dir)
    const { link, fork, phone } = pairedLink(registry, 'full')
    registry.setRuntimeAccess(link.deviceId, 'limited')
    expect(scopeOf(new DeviceRegistry(dir), phone.deviceId)).toHaveProperty('limited')

    const reloaded = new DeviceRegistry(dir)
    reloaded.setRuntimeAccess(link.deviceId, 'full')
    expect(scopeOf(new DeviceRegistry(dir), fork.deviceId)).not.toHaveProperty('limited')
  })

  it('never reuses a pending offer across access modes', () => {
    const registry = new DeviceRegistry(dir)
    const full = registry.getOrCreatePendingDevice('cli', 'runtime')
    const limited = registry.getOrCreatePendingDevice('cli', 'runtime', 'network', [], {
      access: 'limited'
    })
    expect(limited.token).not.toBe(full.token)
    expect(registry.getDevice(full.deviceId)?.access).toBeUndefined()
    expect(registry.getOrCreatePendingDevice('cli', 'runtime').token).toBe(full.token)
  })

  it('shows a repo-limited link only its repos, across restart, through its installations', () => {
    const registry = new DeviceRegistry(dir)
    const link = registry.addDevice('Web session', 'runtime', 'this-computer', [], {
      visibleRepoIds: ['repo-a']
    })
    registry.updateLastSeen(link.deviceId)
    const fork = registry.forkDeviceKey(
      link.deviceId,
      Buffer.alloc(32, 2).toString('base64'),
      'Browser'
    )
    const reloaded = new DeviceRegistry(dir)
    for (const deviceId of [link.deviceId, fork.deviceId]) {
      expect(scopeOf(reloaded, deviceId)).toMatchObject({ repoView: { repoIds: ['repo-a'] } })
    }
    expect(registry.getOrCreatePendingDevice('cli', 'runtime').deviceId).not.toBe(link.deviceId)
  })

  it('rescopes a live link and its installations, and widens it back to every repo', () => {
    const registry = new DeviceRegistry(dir)
    const link = registry.addDevice('Web session', 'runtime', 'this-computer', [], {
      visibleRepoIds: ['repo-a']
    })
    registry.updateLastSeen(link.deviceId)
    const fork = registry.forkDeviceKey(
      link.deviceId,
      Buffer.alloc(32, 3).toString('base64'),
      'Browser'
    )
    expect(registry.setVisibleRepoIds(link.deviceId, ['repo-b'])).toBe(true)
    for (const deviceId of [link.deviceId, fork.deviceId]) {
      expect(scopeOf(registry, deviceId)).toMatchObject({ repoView: { repoIds: ['repo-b'] } })
    }
    expect(registry.setVisibleRepoIds(link.deviceId, undefined)).toBe(true)
    const reloaded = new DeviceRegistry(dir)
    for (const deviceId of [link.deviceId, fork.deviceId]) {
      expect(scopeOf(reloaded, deviceId)).not.toHaveProperty('repoView')
    }
    const phone = registry.addDevice('Phone', 'mobile')
    expect(registry.setVisibleRepoIds(phone.deviceId, ['repo-a'])).toBe(false)
  })

  it('hides every repo from a row whose repo list is malformed on disk', () => {
    const registry = new DeviceRegistry(dir)
    const link = registry.addDevice('Web session', 'runtime')
    const path = join(dir, DEVICE_REGISTRY_FILENAME)
    const rows: Record<string, unknown>[] = JSON.parse(readFileSync(path, 'utf8'))
    writeFileSync(path, JSON.stringify(rows.map((row) => ({ ...row, visibleRepoIds: 'repo-a' }))))
    expect(scopeOf(new DeviceRegistry(dir), link.deviceId)).toMatchObject({
      repoView: { repoIds: [] }
    })
  })
})
