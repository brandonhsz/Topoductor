import { encodePairingOffer } from '../../../../../shared/remote-runtime/pairing/pairing'
import { PAIRING_OFFER_VERSION } from '../../../../../shared/remote-runtime/pairing/mobile-relay-pairing-offer'
import type { RuntimePairingReach } from '../../../../../shared/remote-runtime/pairing/runtime-pairing-reach'
import type { DeviceScope } from '../../../../../shared/remote-runtime/session-graph/runtime-session-contracts'
import type { RuntimeDeviceGrant } from '../../callers/rpc-method-permission'
import type { LiveTransports } from '../live-transports'
import {
  createWebClientUrl,
  DEVICE_REGISTRY_UNAVAILABLE_GUIDANCE,
  pairingUnavailable,
  type CreatedPairingOffer,
  type PairingOfferUnavailable
} from '../runtime-rpc-pairing-types'
import type { RuntimeAccessMode } from '../../../../../shared/remote-runtime/pairing/runtime-access-mode'
import type { AccountPhone, PendingOfferOptions, TokenDeviceEntry } from './device-entry'
import type { HostPairingIdentity } from './host-pairing-identity'
import {
  validatePairingOfferPrerequisites,
  type PairingOfferPrerequisites
} from './pairing-offer-prerequisites'

/** Pairing offers that dial this host's own WebSocket listener. */
export class DirectPairingOffers {
  constructor(
    private readonly host: {
      identity: Pick<
        HostPairingIdentity,
        'deviceRegistry' | 'hostDescriptor' | 'initializationFailure' | 'publicKeyB64'
      >
      transports: Pick<LiveTransports, 'webSocketEndpoint'>
      servesWebClient: boolean
    }
  ) {}

  validatePrerequisites(args: {
    address?: string | null
    createdByDeviceId?: string
  }): PairingOfferPrerequisites {
    return validatePairingOfferPrerequisites(
      {
        pairingInitializationFailure: this.host.identity.initializationFailure,
        webSocketEndpoint: this.host.transports.webSocketEndpoint(),
        deviceRegistry: this.host.identity.deviceRegistry,
        e2eePublicKey: this.host.identity.publicKeyB64
      },
      args
    )
  }

  create(args: {
    address?: string | null
    name?: string
    rotate?: boolean
    scope?: DeviceScope
    // Persist local-only policy on grants so reconnect cannot expose every interface; other callers default to network reach (STA-2370).
    reach?: RuntimePairingReach
    // Grant administrative permissions only at pairing, never as later device upgrades.
    grants?: readonly RuntimeDeviceGrant[]
    // Limited links act only in workspaces they create; absent is full, as before access modes.
    access?: RuntimeAccessMode
    // Desktop UI only; absent keeps headless offers valid until scanned.
    offerTtlMs?: number
    // The paired client whose terminal asked; revoking it revokes the offer and whoever paired with it.
    createdByDeviceId?: string
    // Pre-allocated id for automatic Relay offers whose invite mints before persisting to topo-devices.json.
    deviceId?: string
    // A separate offer that neither reuses nor rotates other pending links (Topo Cloud web sessions).
    isolated?: boolean
    // What an `isolated` offer's row shows (repos, or a guest's private folder), so no other offer
    // reuses the row.
    isolatedRow?: Pick<PendingOfferOptions, 'visibleRepoIds' | 'privateFolder'>
    // A new offer beside any other (PendingOfferOptions).
    accountPhone?: AccountPhone
  }): CreatedPairingOffer | PairingOfferUnavailable {
    const prerequisites = this.validatePrerequisites(args)
    if (!prerequisites.available) {
      return prerequisites
    }
    const { endpoint, publicKeyB64, deviceRegistry } = prerequisites
    const deviceName = args.name ?? `CLI ${new Date().toLocaleDateString()}`
    const scope = args.scope ?? 'runtime'
    let device: TokenDeviceEntry
    try {
      const argsList = [
        deviceName,
        scope,
        args.reach ?? 'network',
        args.grants ?? [],
        {
          offerTtlMs: args.offerTtlMs,
          createdByDeviceId: args.createdByDeviceId,
          access: args.access ?? 'full',
          accountPhone: args.accountPhone,
          ...(args.deviceId ? { deviceId: args.deviceId } : {}),
          ...(args.isolated ? args.isolatedRow : {})
        }
      ] as const
      device = args.isolated
        ? deviceRegistry.addDevice(...argsList)
        : args.rotate
          ? deviceRegistry.rotatePendingDevice(...argsList)
          : args.accountPhone
            ? deviceRegistry.addDevice(...argsList)
            : deviceRegistry.getOrCreatePendingDevice(...argsList)
    } catch (error) {
      console.error('[runtime] Failed to persist pairing credential:', error)
      return pairingUnavailable('device_registry_unavailable', DEVICE_REGISTRY_UNAVAILABLE_GUIDANCE)
    }
    const pairingUrl = encodePairingOffer({
      v: PAIRING_OFFER_VERSION,
      endpoint,
      deviceToken: device.token,
      publicKeyB64,
      pairedDeviceId: device.deviceId,
      scope,
      ...(this.host.identity.hostDescriptor && scope === 'runtime'
        ? { hostDescriptor: this.host.identity.hostDescriptor }
        : {})
    })
    return {
      available: true,
      pairingUrl,
      endpoint,
      deviceId: device.deviceId,
      webClientUrl:
        this.host.servesWebClient && scope === 'runtime'
          ? createWebClientUrl(endpoint, pairingUrl)
          : null,
      offerExpiresAt: device.offerExpiresAt ?? null
    }
  }
}
