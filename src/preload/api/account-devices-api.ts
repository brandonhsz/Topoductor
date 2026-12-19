import type { AccountDevicesState } from '../../shared/account-devices/account-devices-state'

/** Every device signed in to this Topo account, linked with no pairing step. Desktop only. */
export type AccountDevicesApi = {
  state: () => Promise<AccountDevicesState>
  onChanged: (callback: (state: AccountDevicesState) => void) => () => void
  /** Polls Topo Cloud now. */
  refresh: () => Promise<void>
  /** Unlinks the device and signs it out; false when Topo Cloud refused. */
  revoke: (args: { machineId: string }) => Promise<boolean>
  /** Links a computer again whose server the user had removed. */
  relink: (args: { machineId: string }) => Promise<void>
}
