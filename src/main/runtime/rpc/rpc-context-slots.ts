import type { DeviceApprovalsRpcContextSlot } from '../../../shared/remote-runtime/pairing/device-approval-contract'
import type { RelayPhoneReader } from '../mobile-desktop-relay/mobile-relay-host-rows-announcer'
import type { PairedServerCatalog } from '../../../shared/sidebar-list/catalog/sidebar-project-catalog'
import type {
  MobileRelayHostsListResult,
  MobileRelayHostWorktreesResult,
  RelayHostWorktreesOptions
} from '../../../shared/remote-runtime/relay/mobile-relay-hosts-contract'

/** RpcContext slots that only some transports fill. */
export type RpcContextSlots = DeviceApprovalsRpcContextSlot & {
  // Available only on a desktop relay for its configured servers.
  mobileRelayHosts?: {
    list(
      reader?: RelayPhoneReader
    ): MobileRelayHostsListResult | Promise<MobileRelayHostsListResult>
    worktrees(
      hostId: string,
      reader?: RelayPhoneReader,
      options?: RelayHostWorktreesOptions
    ): Promise<MobileRelayHostWorktreesResult>
    projectCatalogs(onCatalogsChanged?: () => void): Promise<PairedServerCatalog[]>
    pauseProjectCatalogs?(): void
    releaseRowHolds?(connectionId: string): void
  }
}
