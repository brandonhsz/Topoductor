import type { TopodPreflightRuntimeIdentity } from '../../../shared/remote-runtime/topod-distribution/topod-profile-preflight'
import {
  TOPOD_STANDALONE_TARBALL_CORE_ARTIFACTS,
  TOPOD_TARBALL_CORE_ARTIFACTS,
  type TopodServerTarballManifest
} from '../../../shared/remote-runtime/serve-supervisor/topod-supervised-update-handoff'
import { isBunCompiledExecutable } from '../../../shared/runtime/bun-compiled-executable'
import type { ExtractedTopodRelease } from './topod-release-archive'

/** An update never changes a host's runtime, so the running one decides which releases fit. */
export function installedTopodRuntime(): TopodServerTarballManifest['runtime'] {
  return isBunCompiledExecutable() ? 'standalone-bun' : 'node'
}

export function installedTopodCoreArtifacts(): readonly string[] {
  return installedTopodRuntime() === 'node'
    ? TOPOD_TARBALL_CORE_ARTIFACTS
    : TOPOD_STANDALONE_TARBALL_CORE_ARTIFACTS
}

export function topodReleaseRuntimeIdentity(
  release: ExtractedTopodRelease
): TopodPreflightRuntimeIdentity {
  return release.runtime === 'node'
    ? { runtime: 'node', runtimeVersion: release.nodeVersion }
    : { runtime: 'bun', runtimeVersion: '*' }
}
