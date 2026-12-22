import type { DeviceScope } from '../../../../../shared/remote-runtime/session-graph/runtime-session-contracts'
import type { RuntimePairingReach } from '../../../../../shared/remote-runtime/pairing/runtime-pairing-reach'
import type { RuntimeDeviceGrant } from '../../callers/rpc-method-permission'
import { mintTokenDevice } from './device-credential'
import { DeviceRegistrySightings } from './device-registry-sightings'
import { validGrants } from './device-registry-row-validation'
import type { DeviceEntry, PendingOfferOptions, TokenDeviceEntry } from './device-entry'
import {
  reusablePairingOffer,
  withoutExpiredUnboundOffers,
  withoutStaleUnreusableUnboundOffers
} from './pairing-offer-expiry'

/** Pairing offers: never-seen token rows minted, reused and rotated for QR codes and access links. */
export class DeviceRegistryOffers extends DeviceRegistrySightings {
  addDevice(
    name: string,
    scope: DeviceScope = 'mobile',
    pairingReach: RuntimePairingReach = 'network',
    grants: readonly RuntimeDeviceGrant[] = [],
    options: PendingOfferOptions = {}
  ): TokenDeviceEntry {
    return this.createAndPersistDevice(this.devices, name, scope, pairingReach, grants, options)
  }

  private createAndPersistDevice(
    existingDevices: DeviceEntry[],
    name: string,
    scope: DeviceScope,
    pairingReach: RuntimePairingReach,
    grants: readonly RuntimeDeviceGrant[],
    options: PendingOfferOptions
  ): TokenDeviceEntry {
    const entry = mintTokenDevice(name, scope, pairingReach, grants, options)
    const nextDevices = [...existingDevices, entry]
    // Credentials become valid only after durable persistence.
    this.devices = this.save(nextDevices)
    this.sessionTokens.set(entry.deviceId, entry.token)
    if (options.accountPhone) {
      this.separateOfferIds.add(entry.deviceId)
    }
    return { ...(this.getDevice(entry.deviceId) ?? entry), token: entry.token }
  }

  /** Coalesce re-advertisement onto one unused token so repeated QR requests cannot orphan credentials. */
  getOrCreatePendingDevice(
    name: string,
    scope: DeviceScope = 'mobile',
    pairingReach: RuntimePairingReach = 'network',
    grants: readonly RuntimeDeviceGrant[] = [],
    options: PendingOfferOptions = {}
  ): TokenDeviceEntry {
    // Never show a QR for an offer an admin removed on disk.
    this.adoptExternalEdits({ fresh: true })
    // Relay-bound rows leave through the caller's discard, which queues the cloud revoke first.
    const live = withoutExpiredUnboundOffers(this.devices, this.seenDeviceIds)
    if (live !== this.devices) {
      this.saveOrLog({}, 'prune expired pairing offers', this.devices, live)
    }
    // Reuse only identical grants and access so re-advertisement cannot expand permissions.
    const existing = this.getPendingDevice(
      scope,
      options.offerTtlMs,
      grants,
      options.createdByDeviceId,
      options.access
    )
    if (existing) {
      // Widen advertised reach, never narrow it and break an off-host link already handed out.
      const widen = pairingReach === 'network' && existing.pairingReach !== 'network'
      // Removed on disk meanwhile: mint a fresh offer rather than hand out a revoked one.
      const offered = widen ? this.setPairingReach(existing, 'network') : existing
      return offered ?? this.addDevice(name, scope, pairingReach, grants, options)
    }
    const retained = withoutStaleUnreusableUnboundOffers(
      this.devices,
      scope,
      this.seenDeviceIds,
      validGrants(grants, scope) ?? [],
      options.offerTtlMs,
      options.createdByDeviceId,
      (device) => this.sessionTokens.has(device.deviceId) || device.token !== undefined
    )
    return this.createAndPersistDevice(retained, name, scope, pairingReach, grants, options)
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
    options: PendingOfferOptions = {}
  ): TokenDeviceEntry {
    // Authentication marks seen before child sync, so pending runtime offers cannot have children.
    const pending = new Set<DeviceEntry>(this.listPendingDevices(scope, options.createdByDeviceId))
    this.dropSessionTokens([...pending].map((d) => d.deviceId))
    const retained = this.devices.filter((d) => !pending.has(d))
    return this.createAndPersistDevice(retained, name, scope, pairingReach, grants, options)
  }

  /** The offer re-advertisement under `offerTtlMs` would reuse (only when its token is still in memory). */
  getPendingDevice(
    scope: DeviceScope = 'mobile',
    offerTtlMs?: number,
    grants: readonly RuntimeDeviceGrant[] = [],
    createdByDeviceId?: string,
    access: PendingOfferOptions['access'] = 'full'
  ): TokenDeviceEntry | null {
    this.adoptExternalEdits({ fresh: true })
    return reusablePairingOffer(
      this.pendingOffersWithSessionTokens(this.listPendingDevices(scope)),
      validGrants(grants, scope) ?? [],
      offerTtlMs,
      createdByDeviceId,
      scope === 'runtime' ? access : 'full'
    )
  }
}
