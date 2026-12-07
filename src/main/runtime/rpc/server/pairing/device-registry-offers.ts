import type { DeviceScope } from '../../../../../shared/runtime-session-contracts'
import type { RuntimePairingReach } from '../../../../../shared/runtime-pairing-reach'
import type { RuntimeAccessMode } from '../../../../../shared/remote-runtime/pairing/runtime-access-mode'
import type { RuntimeDeviceGrant } from '../../rpc-method-permission'
import { mintTokenDevice } from './device-credential'
import { DeviceRegistrySightings } from './device-registry-sightings'
import { validGrants } from './device-registry-row-validation'
import type { DeviceEntry, TokenDeviceEntry } from './device-entry'
import {
  expiredPairingOffers,
  pendingPairingOffers,
  reusablePairingOffer,
  withoutExpiredUnboundOffers
} from './pairing-offer-expiry'

/** Pairing offers: never-seen token rows minted, reused and rotated for QR codes and access links. */
export class DeviceRegistryOffers extends DeviceRegistrySightings {
  getDevice(deviceId: string): DeviceEntry | null {
    return this.devices.find((d) => d.deviceId === deviceId) ?? null
  }

  addDevice(
    name: string,
    scope: DeviceScope = 'mobile',
    pairingReach: RuntimePairingReach = 'network',
    grants: readonly RuntimeDeviceGrant[] = [],
    offerTtlMs?: number,
    access: RuntimeAccessMode = 'full'
  ): TokenDeviceEntry {
    return this.createAndPersistDevice(
      this.devices,
      name,
      scope,
      pairingReach,
      grants,
      offerTtlMs,
      access
    )
  }

  private createAndPersistDevice(
    existingDevices: DeviceEntry[],
    name: string,
    scope: DeviceScope,
    pairingReach: RuntimePairingReach,
    grants: readonly RuntimeDeviceGrant[],
    offerTtlMs: number | undefined,
    access: RuntimeAccessMode
  ): TokenDeviceEntry {
    const entry = mintTokenDevice(name, scope, pairingReach, grants, offerTtlMs, access)
    const nextDevices = [...existingDevices, entry]
    // Credentials become valid only after durable persistence.
    this.devices = this.save(nextDevices)
    return entry
  }

  /** Coalesce re-advertisement onto one unused token so repeated QR requests cannot orphan credentials. */
  getOrCreatePendingDevice(
    name: string,
    scope: DeviceScope = 'mobile',
    pairingReach: RuntimePairingReach = 'network',
    grants: readonly RuntimeDeviceGrant[] = [],
    offerTtlMs?: number,
    access: RuntimeAccessMode = 'full'
  ): TokenDeviceEntry {
    // Never show a QR for an offer an admin removed on disk.
    this.adoptExternalEdits({ fresh: true })
    // Relay-bound rows leave through the caller's discard, which queues the cloud revoke first.
    const live = withoutExpiredUnboundOffers(this.devices, this.seenDeviceIds)
    if (live !== this.devices) {
      this.saveOrLog({}, 'prune expired pairing offers', this.devices, live)
    }
    // Reuse only identical grants and access so re-advertisement cannot expand permissions.
    const existing = this.getPendingDevice(scope, offerTtlMs, grants, access)
    if (existing) {
      // Widen advertised reach, never narrow it and break an off-host link already handed out.
      const widen = pairingReach === 'network' && existing.pairingReach === 'this-computer'
      // Removed on disk meanwhile: mint a fresh offer rather than hand out a revoked one.
      const offered = widen ? this.setPairingReach(existing, 'network') : existing
      return offered ?? this.addDevice(name, scope, pairingReach, grants, offerTtlMs, access)
    }
    return this.addDevice(name, scope, pairingReach, grants, offerTtlMs, access)
  }

  private setPairingReach(
    existing: TokenDeviceEntry,
    pairingReach: RuntimePairingReach
  ): TokenDeviceEntry | null {
    const updated: TokenDeviceEntry = { ...existing, pairingReach }
    return this.replaceRow(existing.deviceId, () => updated) ? updated : null
  }

  /** Explicit QR regeneration revokes leaked unused offers; ordinary re-advertisement reuses them. */
  rotatePendingDevice(
    name: string,
    scope: DeviceScope = 'mobile',
    pairingReach: RuntimePairingReach = 'network',
    grants: readonly RuntimeDeviceGrant[] = [],
    offerTtlMs?: number,
    access: RuntimeAccessMode = 'full'
  ): TokenDeviceEntry {
    // Authentication marks seen before child sync, so pending runtime offers cannot have children.
    const pending = new Set<DeviceEntry>(this.listPendingDevices(scope))
    const retained = this.devices.filter((d) => !pending.has(d))
    return this.createAndPersistDevice(
      retained,
      name,
      scope,
      pairingReach,
      grants,
      offerTtlMs,
      access
    )
  }

  /** The offer re-advertisement under `offerTtlMs` would reuse. */
  getPendingDevice(
    scope: DeviceScope = 'mobile',
    offerTtlMs?: number,
    grants: readonly RuntimeDeviceGrant[] = [],
    access: RuntimeAccessMode = 'full'
  ): TokenDeviceEntry | null {
    this.adoptExternalEdits({ fresh: true })
    const offers = this.listPendingDevices(scope)
    return reusablePairingOffer(
      offers,
      validGrants(grants, scope) ?? [],
      offerTtlMs,
      scope === 'runtime' ? access : 'full'
    )
  }

  listPendingDevices(scope: DeviceScope): TokenDeviceEntry[] {
    return pendingPairingOffers(this.devices, scope, this.seenDeviceIds)
  }

  listExpiredPairingOffers(scope: DeviceScope): DeviceEntry[] {
    return expiredPairingOffers(this.devices, this.seenDeviceIds).filter((d) => d.scope === scope)
  }
}
