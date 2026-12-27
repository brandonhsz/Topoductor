import { advertisedTopodMigrationBlobCapabilities } from '../../../shared/topod-migration/topod-migration-blob-transfer'
import { SESSION_TERMINAL_SCROLLBACK_READ_RUNTIME_CAPABILITY } from '../../../shared/remote-runtime/protocol/session-tabs-runtime-capabilities'
import { TOPOD_MIGRATION_STAYED_TABS_RUNTIME_CAPABILITY } from '../../../shared/remote-runtime/protocol/topod-runtime-capabilities'
import { servesWslMovedPaneHistory } from './topod-migration-wsl-destination'

/**
 * Migration blob kinds this host installs, plus the stored-scrollback read a WSL move's destination
 * serves and the tabs it takes later. Those three stay off everywhere but a WSL host.
 */
export function advertisedTopodMigrationDestinationCapabilities(): string[] {
  const wslHost = servesWslMovedPaneHistory()
  return [
    ...advertisedTopodMigrationBlobCapabilities({ wslHost }),
    ...(wslHost
      ? [
          SESSION_TERMINAL_SCROLLBACK_READ_RUNTIME_CAPABILITY,
          TOPOD_MIGRATION_STAYED_TABS_RUNTIME_CAPABILITY
        ]
      : [])
  ]
}
