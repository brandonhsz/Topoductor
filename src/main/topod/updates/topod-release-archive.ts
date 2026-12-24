import { mkdir, mkdtemp, readdir, readFile, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import {
  compareAppVersions,
  isValidAppVersion
} from '../../../shared/app-lifecycle/identity/app-version'
import {
  TOPOD_NODE_RUNTIME_DIR_PREFIX,
  TOPOD_NODE_RUNTIME_MARKER_FILENAME,
  TOPOD_NODE_RUNTIME_POSIX_EXECUTABLE,
  TOPOD_RUNTIMES_DIRNAME,
  TOPOD_VERSION_FILENAME
} from '../../../shared/remote-runtime/topod-distribution/topod-artifacts'
import {
  TOPOD_REMOTE_DIRNAME,
  parseTopodServerTarballManifest
} from '../../../shared/remote-runtime/serve-supervisor/topod-supervised-update-handoff'
import {
  fetchWithVerifiedRedirects,
  topodLinuxServerAssetName,
  resolveTopodReleaseBaseUrl,
  type TopodReleaseTarget
} from './topod-release-source'
import { streamAndHashDownload } from './topod-release-stream'
import { extractVerifiedTopodTar } from './topod-release-tar'

const TOPOD_STAGING_DIR_PREFIX = '.staging-'
const MAX_VERSION_FILE_BYTES = 4 * 1024
const SHA256_PATTERN = /^[a-f0-9]{64}$/
const FULL_VERSION_PATTERN = /^\d+\.\d+\.\d+\+[a-f0-9]{12}$/

/** Where a Bun release keeps the Node server of the same version. */
export const TOPOD_RELEASE_FALLBACK_DIRNAME = 'topod-node'

export type ExtractedNodeTopod = {
  runtime: 'node'
  topodDir: string
  fullVersion: string
  nodeVersion: string
  nodeSha256: string
  bundledNodeExecutablePath: string
}

export type ExtractedTopodRelease =
  | (ExtractedNodeTopod & { stagingDir: string; topDir: string; appVersion: string })
  | {
      runtime: 'standalone-bun'
      stagingDir: string
      topDir: string
      topodDir: string
      appVersion: string
      fullVersion: string
      bunVersion?: string
      fallback?: ExtractedNodeTopod
      nodeVersion?: undefined
      nodeSha256?: undefined
      bundledNodeExecutablePath?: undefined
    }

// Run under the profile's updater owner, before it hands out any scratch paths.
export async function cleanupStaleTopodStagingDirs(
  userDataPath: string,
  signal?: AbortSignal
): Promise<void> {
  signal?.throwIfAborted()
  const remoteRoot = join(userDataPath, TOPOD_REMOTE_DIRNAME)
  const entries = await readdir(remoteRoot, { withFileTypes: true }).catch(() => [])
  for (const entry of entries) {
    signal?.throwIfAborted()
    if (entry.isDirectory() && entry.name.startsWith(TOPOD_STAGING_DIR_PREFIX)) {
      await rm(join(remoteRoot, entry.name), { recursive: true, force: true }).catch(
        () => undefined
      )
    }
  }
  signal?.throwIfAborted()
}

async function readReleaseMarker(path: string, signal?: AbortSignal): Promise<string> {
  signal?.throwIfAborted()
  const info = await stat(path)
  if (!info.isFile() || info.size > MAX_VERSION_FILE_BYTES) {
    throw new Error(`Release archive contains an invalid marker at ${path}.`)
  }
  return readFile(path, { encoding: 'utf8', signal })
}

async function readExtractedNodeTopod(
  release: { topDir: string; topodDir: string; fullVersion: string; nodeVersion: string },
  signal: AbortSignal | undefined
): Promise<ExtractedNodeTopod> {
  const { topDir, topodDir, fullVersion, nodeVersion } = release
  if (!/^\d+\.\d+\.\d+$/u.test(nodeVersion)) {
    throw new Error('Release archive has incompatible target or Node metadata.')
  }
  const nodeSha256 = (
    await readReleaseMarker(join(topodDir, TOPOD_NODE_RUNTIME_MARKER_FILENAME), signal)
  ).trim()
  if (!SHA256_PATTERN.test(nodeSha256)) {
    throw new Error('Release archive has an invalid topod/.runtime-node digest.')
  }
  const bundledNodeExecutablePath = join(
    topDir,
    TOPOD_RUNTIMES_DIRNAME,
    `${TOPOD_NODE_RUNTIME_DIR_PREFIX}${nodeSha256}`,
    ...TOPOD_NODE_RUNTIME_POSIX_EXECUTABLE.split('/')
  )
  const bundledNode = await stat(bundledNodeExecutablePath)
  if (!bundledNode.isFile() || !(bundledNode.mode & 0o111)) {
    throw new Error('Release archive has no executable bundled Node runtime.')
  }
  return {
    runtime: 'node',
    topodDir,
    fullVersion,
    nodeVersion,
    nodeSha256,
    bundledNodeExecutablePath
  }
}

async function readSlotVersion(topodDir: string, expected: string, signal?: AbortSignal) {
  const found = (await readReleaseMarker(join(topodDir, TOPOD_VERSION_FILENAME), signal)).trim()
  if (found !== expected || !FULL_VERSION_PATTERN.test(found)) {
    throw new Error(
      `Release archive topod/.version (${found}) does not match VERSION (${expected}).`
    )
  }
  return found
}

export async function downloadAndExtractTopodRelease(options: {
  userDataPath: string
  release: TopodReleaseTarget
  baseUrlOverride?: string
  onProgress?: (percent: number) => void
  signal?: AbortSignal
  inactivityTimeoutMs?: number
  fetcher?: typeof fetch
}): Promise<ExtractedTopodRelease> {
  const { fixtureOrigin } = resolveTopodReleaseBaseUrl(options.baseUrlOverride)
  const { release, signal } = options
  signal?.throwIfAborted()
  const remoteRoot = join(options.userDataPath, TOPOD_REMOTE_DIRNAME)
  await mkdir(remoteRoot, { recursive: true, mode: 0o700 })
  const stagingDir = await mkdtemp(join(remoteRoot, TOPOD_STAGING_DIR_PREFIX))
  const archivePath = join(stagingDir, 'release.tar.gz')
  const extractDir = join(stagingDir, 'extracted')

  const downloadController = new AbortController()
  const combinedSignal = signal
    ? AbortSignal.any([signal, downloadController.signal])
    : downloadController.signal
  try {
    const { response } = await fetchWithVerifiedRedirects(release.tarballUrl, {
      fixtureOrigin,
      signal: combinedSignal,
      headersTimeoutOnly: true,
      fetcher: options.fetcher
    })
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined)
      throw new Error(`Failed to download ${release.assetName} (HTTP ${response.status}).`)
    }
    const actualSha256 = await streamAndHashDownload(response, archivePath, {
      onProgress: options.onProgress,
      inactivityTimeoutMs: options.inactivityTimeoutMs,
      downloadController,
      signal
    })
    if (actualSha256 !== release.expectedSha256.toLowerCase()) {
      throw new Error(
        `SHA-256 mismatch for ${release.assetName}: expected ${release.expectedSha256}, got ${actualSha256}.`
      )
    }

    signal?.throwIfAborted()
    await mkdir(extractDir, { mode: 0o700 })
    await extractVerifiedTopodTar(archivePath, join(stagingDir, 'release.tar'), extractDir, signal)

    const entries = await readdir(extractDir, { withFileTypes: true })
    if (entries.length !== 1 || !entries[0].isDirectory()) {
      throw new Error(`Expected one top-level directory in ${release.assetName}.`)
    }
    const topDir = join(extractDir, entries[0].name)
    const versionInfo = parseTopodServerTarballManifest(
      await readReleaseMarker(join(topDir, 'VERSION'), signal)
    )
    if (
      !versionInfo ||
      !isValidAppVersion(versionInfo.appVersion) ||
      !FULL_VERSION_PATTERN.test(versionInfo.topodVersion)
    ) {
      throw new Error(`Release archive ${release.assetName} has an invalid VERSION file.`)
    }
    if (
      !isValidAppVersion(release.version) ||
      compareAppVersions(versionInfo.appVersion, release.version) !== 0
    ) {
      throw new Error(
        `Downloaded archive version (${versionInfo.appVersion}) does not match requested release (${release.version}).`
      )
    }
    const arch = release.assetName === topodLinuxServerAssetName('arm64') ? 'arm64' : 'x64'
    if (
      release.assetName !== topodLinuxServerAssetName(arch) ||
      versionInfo.target !== `linux-${arch}-glibc`
    ) {
      throw new Error(`Release archive ${release.assetName} has incompatible target metadata.`)
    }
    const topodDir = join(topDir, 'topod')
    const fullVersion = await readSlotVersion(topodDir, versionInfo.topodVersion, signal)
    if (versionInfo.runtime === 'standalone-bun') {
      for (const rel of ['topod', 'bin/topo-terminal-host', 'bin/topo-sidecar']) {
        const entryStat = await stat(join(topodDir, ...rel.split('/')))
        if (!entryStat.isFile() || !(entryStat.mode & 0o111)) {
          throw new Error(`Release archive is missing executable topod/${rel}.`)
        }
      }
      const { bunVersion, fallback } = versionInfo
      const fallbackDir = join(topDir, TOPOD_RELEASE_FALLBACK_DIRNAME)
      const node = fallback
        ? await readExtractedNodeTopod(
            {
              topDir,
              topodDir: fallbackDir,
              fullVersion: await readSlotVersion(fallbackDir, fallback.topodVersion, signal),
              nodeVersion: fallback.nodeVersion
            },
            signal
          )
        : undefined
      signal?.throwIfAborted()
      return {
        runtime: 'standalone-bun',
        stagingDir,
        topDir,
        topodDir,
        appVersion: versionInfo.appVersion,
        fullVersion,
        ...(bunVersion ? { bunVersion } : {}),
        ...(node ? { fallback: node } : {})
      }
    }
    const node = await readExtractedNodeTopod(
      { topDir, topodDir, fullVersion, nodeVersion: versionInfo.nodeVersion },
      signal
    )
    signal?.throwIfAborted()
    return { ...node, stagingDir, topDir, appVersion: versionInfo.appVersion }
  } catch (error) {
    await rm(stagingDir, { recursive: true, force: true }).catch((cleanupError: unknown) => {
      throw new AggregateError([error, cleanupError], 'Release staging and scratch cleanup failed.')
    })
    signal?.throwIfAborted()
    throw error
  }
}
