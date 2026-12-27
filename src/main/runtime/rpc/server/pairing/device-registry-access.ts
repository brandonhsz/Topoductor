import type { RuntimeAccessMode } from '../../../../../shared/remote-runtime/pairing/runtime-access-mode'
import {
  planAccountDeviceAdmission,
  type AccountDeviceAdmission,
  type AccountDeviceAsk
} from './account-device-admission'
import { mintTokenDevice } from './device-credential'
import { approvedRow, deniedRow, findPendingApprovalRow } from './device-approval'
import type { DeviceEntry, TokenDeviceEntry } from './device-entry'
import type { DeviceRegistryStore } from './device-registry-store'
import type { DeviceSessionTokens } from './device-session-tokens'
import { withRuntimeAccess, withVisibleRepoIds } from './runtime-access-lineage'

/** Owner decisions on paired rows: approvals, link access, and the account's own devices. */
export class DeviceRegistryAccess {
  constructor(
    private readonly store: Pick<
      DeviceRegistryStore,
      'adoptExternalEdits' | 'devices' | 'getDevice' | 'save'
    >,
    private readonly sessionTokens: Pick<DeviceSessionTokens, 'keep'>
  ) {}

  /** Durable before the reply: an approval must survive a restart, and so must a denial. */
  decideDeviceApproval(code: string, decision: 'approve' | 'deny', now = Date.now()): DeviceEntry {
    this.store.adoptExternalEdits({ fresh: true })
    const row = findPendingApprovalRow(this.store.devices, code, now)
    const decided = decision === 'approve' ? approvedRow(row, now) : deniedRow(row)
    this.store.save(
      this.store.devices.map((device) => (device === row ? decided : device)),
      { durable: true }
    )
    return this.store.getDevice(row.deviceId) ?? decided
  }

  /** Host-owner change; reaches the link's own installations and the phones it relays. */
  setRuntimeAccess(deviceId: string, access: RuntimeAccessMode): DeviceEntry | null {
    this.store.adoptExternalEdits({ fresh: true })
    const next = withRuntimeAccess(this.store.devices, deviceId, access)
    if (!next) {
      return null
    }
    this.store.save(next, { durable: true })
    return this.store.getDevice(deviceId)
  }

  setVisibleRepoIds(deviceId: string, repoIds: readonly string[] | undefined): boolean {
    this.store.adoptExternalEdits({ fresh: true })
    const next = withVisibleRepoIds(this.store.devices, deviceId, repoIds)
    if (!next) {
      return false
    }
    this.store.save(next, { durable: true })
    return true
  }

  /** Durable before the offer leaves: the row must outlive a restart before its key can sign in. */
  admitAccountDevice(
    ask: AccountDeviceAsk,
    now = Date.now()
  ): Pick<AccountDeviceAdmission, 'device' | 'superseded'> {
    this.store.adoptExternalEdits({ fresh: true })
    const plan = planAccountDeviceAdmission(this.store.devices, ask, now)
    if (plan.nextDevices.some((device, index) => device !== this.store.devices[index])) {
      this.store.save(plan.nextDevices, { durable: true })
    }
    return {
      device: this.store.getDevice(plan.device.deviceId) ?? plan.device,
      superseded: plan.superseded
    }
  }

  /** A fresh relay pairing row for the account's phone, never reused for another; the rows its
   *  earlier asks left are superseded. */
  admitAccountPhone(ask: { machineId: string; name: string; offerTtlMs: number }): {
    device: TokenDeviceEntry
    superseded: DeviceEntry[]
  } {
    this.store.adoptExternalEdits({ fresh: true })
    const superseded = this.store.devices.filter(
      (device) => device.accountDevice?.machineId === ask.machineId
    )
    const minted = mintTokenDevice(ask.name, 'mobile', 'relay', [], { offerTtlMs: ask.offerTtlMs })
    const entry: TokenDeviceEntry = { ...minted, accountDevice: { machineId: ask.machineId } }
    this.store.save([...this.store.devices, entry], { durable: true })
    this.sessionTokens.keep(entry.deviceId, entry.token)
    return {
      device: { ...(this.store.getDevice(entry.deviceId) ?? entry), token: entry.token },
      superseded
    }
  }
}
