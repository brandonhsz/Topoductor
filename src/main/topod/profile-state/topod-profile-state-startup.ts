import { createProfileStateStoreForStartup } from '../../persistence/profile-state/startup/profile-state-startup-authority'
import type { ProfileStateStoreFactoryResult } from '../../persistence/profile-state/startup/profile-state-store-factory'
import { ensureActiveTopoProfile } from '../../topo-profiles/profile-index-store'
import { initializeTeamCapabilities } from '../../topo-profiles/cloud-auth/initialize-team-capabilities'
import { initTopoProfilePaths } from '../../topo-profiles/profile-storage-paths'
import { initSshHostKeyStoreFile } from '../../ssh/host-keys/ssh-host-key-store'
import { initTopodHeldFenceTokenFile } from '../../managed-server/activation/topod-held-fence-tokens'
import { emitTopodProfileStateAuthoritySelected } from './topod-profile-state-telemetry'
import { isWslHostTopodProcess } from '../../wsl/filesystem/wsl-guest-windows-drive-path'
import { recordTopodServedProfile } from '../topod-served-profile'

/** WSL hosts are held to a per-distro memory budget; the idle writer thread costs ~13-15 MB. */
export const WSL_HOST_PROFILE_WRITER_IDLE_STOP_MS = 60_000

/** SSH hosts keep their writer thread running; WSL hosts and desktop retire it when idle. */
export function topodProfileWriterIdleStopMs(
  isWslHost: () => boolean = isWslHostTopodProcess
): number | undefined {
  return isWslHost() ? WSL_HOST_PROFILE_WRITER_IDLE_STOP_MS : undefined
}

type TopodProfileStateStartup = {
  store: ProfileStateStoreFactoryResult['store']
  authority: {
    backend: ProfileStateStoreFactoryResult['backend']
    classification: ProfileStateStoreFactoryResult['classification']
    authority_mode: 'sqlite-established'
    runtime: 'topod'
    migrated: boolean
  }
}

export async function createTopodProfileStateStartup(
  userDataPath: string
): Promise<TopodProfileStateStartup> {
  initTopoProfilePaths()
  const profile = ensureActiveTopoProfile(userDataPath)
  await initializeTeamCapabilities(userDataPath, profile.profile)
  // Real persistence avoids falsely empty RPCs; headless authority keeps automations owned by this host.
  const result = await createProfileStateStoreForStartup({
    userDataPath,
    dataFile: profile.dataFile,
    databaseFile: profile.stateDatabaseFile,
    profileId: profile.profile.id,
    runtime: 'topod',
    storageAuthority: 'runtime',
    writerIdleStopMs: topodProfileWriterIdleStopMs()
  })
  const authority = {
    backend: result.backend,
    classification: result.classification,
    authority_mode: 'sqlite-established' as const,
    runtime: 'topod' as const,
    migrated: result.migrated
  }
  try {
    initSshHostKeyStoreFile(profile.dataFile)
    initTopodHeldFenceTokenFile(profile.dataFile)
    emitTopodProfileStateAuthoritySelected(authority)
    recordTopodServedProfile(profile.profile.id)
    return { store: result.store, authority }
  } catch (error) {
    try {
      await result.store.freezeWritesAsync()
    } catch (closeError) {
      console.error(
        '[persistence] Failed to close profile persistence after startup failure:',
        closeError
      )
    }
    throw error
  }
}
