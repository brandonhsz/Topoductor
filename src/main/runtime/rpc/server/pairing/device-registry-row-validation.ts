import type { DeviceScope } from '../../../../../shared/remote-runtime/session-graph/runtime-session-contracts'
import type { RelayDeviceBinding } from '../../../mobile-cloud-relay/pairing/relay-revoke-outbox'
import type { AccountPhone, DeviceEntry, DeviceTopoAccount } from './device-entry'
import { parseMobilePushRegistration } from '../../../../../shared/notifications/mobile-push-contract'
import { isDevicePublicKeyB64 } from '../../../../../shared/remote-runtime/pairing/device-key-proof'
import { isExchangeDeviceToken } from '../../../../../shared/remote-runtime/pairing/ticket-exchange-contract'
import { RUNTIME_DEVICE_GRANTS, type RuntimeDeviceGrant } from '../../callers/rpc-method-permission'
import { isRecord } from '../../../../../shared/agent-status/child-work/agent-status-child-work-value-guards'
import { NETWORK_SOURCE_CLASSES } from '../../transports/websocket/source-admission/network-source-class'
import { isPairingTokenHash } from './device-token-hash'
import { validDeviceApproval } from './device-approval'

const GRANTABLE: ReadonlySet<string> = new Set(RUNTIME_DEVICE_GRANTS)

function isRuntimeDeviceGrant(value: unknown): value is RuntimeDeviceGrant {
  return typeof value === 'string' && GRANTABLE.has(value)
}

export function validGrants(value: unknown, scope: DeviceScope): RuntimeDeviceGrant[] | undefined {
  if (scope !== 'runtime' || !Array.isArray(value)) {
    return undefined
  }
  const grants = [...new Set(value.filter(isRuntimeDeviceGrant))].sort()
  return grants.length > 0 ? grants : undefined
}

export function validRelayBinding(
  value: unknown,
  deviceId: string
): RelayDeviceBinding | undefined {
  if (!isRecord(value)) {
    return undefined
  }
  return value.relayDeviceId === deviceId &&
    typeof value.relayHostId === 'string' &&
    typeof value.ownerIdentityKey === 'string'
    ? {
        relayHostId: value.relayHostId,
        relayDeviceId: deviceId,
        ownerIdentityKey: value.ownerIdentityKey,
        ...(typeof value.inviteExpiresAt === 'number' && Number.isFinite(value.inviteExpiresAt)
          ? { inviteExpiresAt: value.inviteExpiresAt }
          : {})
      }
    : undefined
}

function isTimestamp(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

// Damaged, it matches no pass, so the phone stays out rather than counting as paired by QR.
export function validAccountPhone(value: unknown): AccountPhone {
  const read = (field: unknown): string => (typeof field === 'string' ? field : '')
  const phone = isRecord(value) ? value : {}
  return {
    accountId: read(phone.accountId),
    sessionId: read(phone.sessionId),
    phoneKey: read(phone.phoneKey)
  }
}

/** Null for a row without a usable identity; the caller must treat the registry as doubtful. */
function validTopoAccount(value: unknown): DeviceTopoAccount | undefined {
  return typeof value === 'object' &&
    value !== null &&
    'id' in value &&
    'name' in value &&
    typeof value.id === 'string' &&
    value.id.length > 0 &&
    typeof value.name === 'string'
    ? {
        id: value.id,
        name: value.name,
        ...('computer' in value && typeof value.computer === 'string' && value.computer
          ? { computer: value.computer }
          : {})
      }
    : undefined
}

// Present but malformed hides every repo rather than showing them all.
function validVisibleRepoIds(value: unknown): string[] | undefined {
  if (value === undefined) {
    return undefined
  }
  return Array.isArray(value) ? value.filter((id): id is string => typeof id === 'string') : []
}

// Present but malformed keeps a folder and workspace nothing matches, rather than full access.
function validPrivateFolder(value: unknown): DeviceEntry['privateFolder'] {
  if (value === undefined) {
    return undefined
  }
  return isRecord(value) &&
    typeof value.root === 'string' &&
    typeof value.name === 'string' &&
    typeof value.workspaceId === 'string'
    ? { root: value.root, name: value.name, workspaceId: value.workspaceId }
    : { root: '', name: '', workspaceId: '' }
}

export function normalizeLoadedDeviceRow(device: unknown): DeviceEntry | null {
  if (
    !isRecord(device) ||
    typeof device.deviceId !== 'string' ||
    !device.deviceId ||
    !isTimestamp(device.pairedAt) ||
    !isTimestamp(device.lastSeenAt)
  ) {
    return null
  }
  return {
    ...device,
    deviceId: device.deviceId,
    name: typeof device.name === 'string' ? device.name : '',
    // Why: a non-string bearer can never match, so the row stays listed but inert.
    token: typeof device.token === 'string' ? device.token : undefined,
    tokenHash: isPairingTokenHash(device.tokenHash) ? device.tokenHash : undefined,
    pairedAt: device.pairedAt,
    lastSeenAt: device.lastSeenAt,
    lastSourceClass: NETWORK_SOURCE_CLASSES.find((value) => value === device.lastSourceClass),
    // Legacy registries held phones only; missing scope must not grant CLI powers.
    scope: device.scope === 'runtime' ? 'runtime' : 'mobile',
    grants: validGrants(device.grants, device.scope === 'runtime' ? 'runtime' : 'mobile'),
    // Unknown values must not widen: anything but an exact older-row absence stays limited.
    access: device.access === undefined ? undefined : 'limited',
    visibleRepoIds: validVisibleRepoIds(device.visibleRepoIds),
    privateFolder: validPrivateFolder(device.privateFolder),
    relayBinding: validRelayBinding(device.relayBinding, device.deviceId),
    mobilePairingConnectionMode:
      device.mobilePairingConnectionMode === 'local-only' ? 'local-only' : 'automatic',
    // Older grants reached the network; preserve all-interface binding on reconnect.
    pairingReach:
      device.pairingReach === 'this-computer' || device.pairingReach === 'relay'
        ? device.pairingReach
        : 'network',
    // Bad push metadata must not fail registry load and strand all devices.
    pushRegistration: parseMobilePushRegistration(device.pushRegistration),
    hasRegisteredOwnPush: device.hasRegisteredOwnPush === true ? true : undefined,
    parentDeviceId: typeof device.parentDeviceId === 'string' ? device.parentDeviceId : undefined,
    delegatedBrowser: device.delegatedBrowser === true ? true : undefined,
    topoAccount: validTopoAccount(device.topoAccount),
    phoneKey: typeof device.phoneKey === 'string' ? device.phoneKey : undefined,
    credentialRevision:
      typeof device.credentialRevision === 'number' &&
      Number.isSafeInteger(device.credentialRevision) &&
      device.credentialRevision > 0
        ? device.credentialRevision
        : undefined,
    callerFingerprint:
      typeof device.callerFingerprint === 'string' && device.callerFingerprint.length > 0
        ? device.callerFingerprint
        : undefined,
    // Unreadable expiry fails open to today's never-expiring offer.
    offerExpiresAt: isTimestamp(device.offerExpiresAt) ? device.offerExpiresAt : undefined,
    ticket: device.ticket === true ? true : undefined,
    bearerRetired: device.bearerRetired === true ? true : undefined,
    exchangeToken: isExchangeDeviceToken(device.exchangeToken) ? device.exchangeToken : undefined,
    exchangeTokenHash: isPairingTokenHash(device.exchangeTokenHash)
      ? device.exchangeTokenHash
      : undefined,
    ticketFirstSeenAt: isTimestamp(device.ticketFirstSeenAt) ? device.ticketFirstSeenAt : undefined,
    servesSessionBrowsers: device.servesSessionBrowsers === true ? true : undefined,
    approval: validDeviceApproval(device.approval),
    createdByDeviceId:
      typeof device.createdByDeviceId === 'string' ? device.createdByDeviceId : undefined,
    originClientInstanceId:
      typeof device.originClientInstanceId === 'string' ? device.originClientInstanceId : undefined,
    accountDevice: validAccountDevice(device.accountDevice),
    accountPhone:
      device.accountPhone === undefined ? undefined : validAccountPhone(device.accountPhone),
    ...validDeviceKeyFields(device)
  }
}

function validAccountDevice(value: unknown): DeviceEntry['accountDevice'] {
  return isRecord(value) && typeof value.machineId === 'string' && value.machineId.length > 0
    ? { machineId: value.machineId }
    : undefined
}

// Malformed keyed rows stay keyed and unauthenticatable; never fall back to bearer auth.
function validDeviceKeyFields(
  device: Record<string, unknown>
): Pick<DeviceEntry, 'credentialKind' | 'devicePublicKeyB64' | 'forkedFrom' | 'ephemeral'> {
  if (device.credentialKind !== 'device-key') {
    return {
      credentialKind: undefined,
      devicePublicKeyB64: undefined,
      forkedFrom: undefined,
      ephemeral: undefined
    }
  }
  return {
    credentialKind: 'device-key',
    devicePublicKeyB64: isDevicePublicKeyB64(device.devicePublicKeyB64)
      ? device.devicePublicKeyB64
      : undefined,
    forkedFrom: typeof device.forkedFrom === 'string' ? device.forkedFrom : undefined,
    ephemeral: device.ephemeral === true ? true : undefined
  }
}
