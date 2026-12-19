// What the window's device list shows: this device's view of its Topo account's devices.
import type { AccountDevice } from './account-devices-cloud-contract'

export type AccountDeviceLinkState = 'linked' | 'linking' | 'dismissed' | 'paired-by-hand' | 'none'

export type AccountDevicesState =
  | { status: 'off' }
  | { status: 'signed-out' }
  | { status: 'unavailable'; error: string }
  | {
      status: 'on'
      self: string
      devices: (AccountDevice & { link: AccountDeviceLinkState })[]
    }
