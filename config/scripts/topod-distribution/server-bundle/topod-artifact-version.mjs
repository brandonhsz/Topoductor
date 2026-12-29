import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  TOPOD_MOBILE_WEB_MANIFEST,
  TOPOD_VERSION,
  topodArtifactFilenames,
  topodIdentityFilenames
} from '../../../../src/shared/remote-runtime/topod-distribution/topod-artifacts.ts'
import { topodStandaloneArtifactFilenames } from '../../../../src/shared/remote-runtime/topod-distribution/topod-standalone-artifacts.ts'
import { readTopodMobileWebAssetFilenames } from './topod-mobile-web-bundle.mjs'

/** The runtime enters through `.runtime-node`'s executableSha256 string, never its bytes. */
export function computeTopodFullVersion(
  artifactDir,
  { target, agentBrowserFilename, standalone = false }
) {
  const hash = createHash('sha256')
  const filenames = standalone
    ? topodStandaloneArtifactFilenames(
        target,
        existsSync(join(artifactDir, TOPOD_MOBILE_WEB_MANIFEST))
          ? readTopodMobileWebAssetFilenames(artifactDir)
          : null
      )
    : topodArtifactFilenames(target, readTopodMobileWebAssetFilenames(artifactDir))
  const identity = new Set(topodIdentityFilenames(filenames))
  for (const filename of filenames) {
    const artifactPath = join(artifactDir, filename)
    if (!existsSync(artifactPath)) {
      const manifestFile = standalone
        ? 'src/shared/remote-runtime/topod-distribution/topod-standalone-artifacts.ts'
        : 'src/shared/remote-runtime/topod-distribution/topod-artifacts.ts'
      throw new Error(
        `topod declares ${filename} in ${standalone ? 'STANDALONE_COMMON_FILES' : 'TOPOD_ARTIFACTS'} ` +
          `but never emitted it. Add the build step, or drop it from ${manifestFile}.`
      )
    }
    if (identity.has(filename)) {
      hash.update(readFileSync(artifactPath))
    }
  }
  if (agentBrowserFilename && existsSync(join(artifactDir, agentBrowserFilename))) {
    hash.update(readFileSync(join(artifactDir, agentBrowserFilename)))
  }
  return `${TOPOD_VERSION}+${hash.digest('hex').slice(0, 12)}`
}
