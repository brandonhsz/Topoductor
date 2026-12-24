/** Resolves an installed slot to something a supervisor may start. */
import type { ServeRuntimeSelection } from '../../../../shared/remote-runtime/serve-supervisor/topod-local-serve-selection'
import type { TopodRuntimeFallbackState } from '../../../../shared/remote-runtime/topod-distribution/topod-runtime-fallback'
import {
  TOPOD_STANDALONE_TARBALL_CORE_ARTIFACTS,
  TOPOD_TARBALL_CORE_ARTIFACTS
} from '../../../../shared/remote-runtime/serve-supervisor/topod-supervised-update-handoff'
import type { TopodHostTransport } from '../../../../main/managed-server/install/topod-host-transport'
import {
  computeRemoteInstallDir,
  isRemoteInstallComplete,
  TOPOD_INSTALL_MODEL
} from '../../../../main/managed-server/topod-serve-update-runtime'
import type { RemoteHostPlatform } from '../../../../main/ssh/remote-host/ssh-remote-platform'
import { resolveTopodSlotRuntime } from './serve-topod-pinned-runtime'

export type ResolvedActiveTopodSlot = Extract<ServeRuntimeSelection, { kind: 'topod' }> & {
  slotDir: string
  nodeSha256: string | null
  appVersion: string
}

export type SupervisedTopodBootBlocked = {
  kind: 'blocked'
  code: string
  /** The slot the record names as active, when one could be read. */
  slot: string | null
  /** Another run or a later attempt may clear it; otherwise an operator must. */
  retry: boolean
  diagnostic: string
}

export type SupervisedTopodBootOptions = {
  appRoot: string
  userDataPath: string
  conn: TopodHostTransport
  host: RemoteHostPlatform
  log?: (line: string) => void
  /** This run's runtime verdict, only while a full disk keeps it from being saved. */
  unsavedVerdict?: TopodRuntimeFallbackState['failed']
}

/** Null names what is missing through `onMissing`; a slot is usable only with its executable runtime. */
export async function resolveSupervisedTopodSlot(
  options: SupervisedTopodBootOptions,
  version: string,
  appVersion: string,
  onMissing: (what: string) => void
): Promise<ResolvedActiveTopodSlot | null> {
  const slotDir = computeRemoteInstallDir(TOPOD_INSTALL_MODEL, options.userDataPath, version)
  const resolved = await resolveTopodSlotRuntime(options, slotDir)
  if (!resolved) {
    onMissing('its runtime executable')
    return null
  }
  const required = resolved.isStandalone
    ? TOPOD_STANDALONE_TARBALL_CORE_ARTIFACTS
    : TOPOD_TARBALL_CORE_ARTIFACTS
  const complete = await isRemoteInstallComplete(
    options.conn,
    { ...TOPOD_INSTALL_MODEL, requiredArtifacts: () => [...required] },
    slotDir,
    options.host
  )
  if (!complete) {
    onMissing('a required slot file')
    return null
  }
  return {
    kind: 'topod',
    runtime: resolved.runtime,
    entry: resolved.entry,
    version,
    slotDir,
    nodeSha256: resolved.nodeSha256,
    appVersion
  }
}
