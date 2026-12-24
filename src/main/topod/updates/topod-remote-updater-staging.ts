import { rm } from 'node:fs/promises'
import { compareAppVersions } from '../../../shared/app-lifecycle/identity/app-version'
import { errorMessage } from '../../../shared/errors/error-message'
import type { TopodTerminalCensus } from '../../../shared/remote-runtime/topod-lifecycle/topod-terminal-census'
import { topodCandidateAwaitsCommit } from '../../../shared/remote-runtime/serve-supervisor/topod-supervised-update-handoff'
import { withTopodActivationLock } from '../../managed-server/activation/topod-activation-lock'
import { readTopodActivationRecordStrict } from '../../managed-server/activation/topod-activation-record-store'
import type { TopodDaemonProtocolFacts } from '../../managed-server/activation/topod-daemon-protocol-crossing'
import type { TopodHostTransport } from '../../managed-server/install/topod-host-transport'
import { readRemoteTopodBuildHash } from '../../managed-server/install/topod-remote-build-hash'
import { installTopodBundle } from '../../managed-server/install/topod-remote-install'
import {
  TopodPreflightUnansweredError,
  preflightInstalledTopod
} from '../../managed-server/install/topod-remote-preflight'
import { TOPOD_INSTALL_MODEL } from '../../managed-server/install/remote-install-model'
import { computeRemoteInstallDir } from '../../managed-server/install/remote-versioned-install'
import type { RemoteHostPlatform } from '../../ssh/remote-host/ssh-remote-platform'
import {
  mayRunTopodOnBun,
  topodRuntimePairOf
} from '../../../shared/remote-runtime/topod-distribution/topod-runtime-fallback'
import {
  noteTopodBunFailure,
  readTopodRuntimeFallbackState,
  recordTopodRuntimePair
} from '../../managed-server/activation/topod-runtime-fallback-store'
import { downloadAndExtractTopodRelease, type ExtractedNodeTopod } from './topod-release-archive'
import {
  installedTopodRuntime,
  topodCoreArtifacts,
  topodReleaseRuntimeIdentity
} from './topod-release-runtime'
import type { LinuxServerArch, TopodReleaseTarget } from './topod-release-source'
import { probeTopodRemoteStoreWritable } from './topod-remote-updater-eligibility'
import { assertTopodTerminalRestartSafe } from './topod-terminal-restart-safety'
import { cancellableTransport, gcStandaloneTopodSlots } from './topod-standalone-slot-gc'

export type StagedTopodCandidate = {
  fullVersion: string
  appVersion: string
  buildHash: string
  remoteDir: string
  daemonProtocol: TopodDaemonProtocolFacts | null
  liveDaemonProtocols?: readonly number[] | null
}

export async function stageAndPreflightTopodRelease(options: {
  userDataPath: string
  installRoot: string
  arch: LinuxServerArch
  host: RemoteHostPlatform
  release: TopodReleaseTarget
  /** Cancels download, install, preflight and cleanup work; owned locks are still released. */
  signal?: AbortSignal
  downloadRelease?: typeof downloadAndExtractTopodRelease
  conn?: TopodHostTransport
  installBundle?: typeof installTopodBundle
  preflight?: typeof preflightInstalledTopod
  readBuildHash?: typeof readRemoteTopodBuildHash
  collectTerminalCensus?: () => Promise<TopodTerminalCensus>
  gcUnpinnedSlots?: typeof gcStandaloneTopodSlots
  onPercent: (percent: number) => void
}): Promise<StagedTopodCandidate> {
  const { signal } = options
  if (!(await probeTopodRemoteStoreWritable(options.userDataPath, signal))) {
    throw new Error('Update storage directory is not writable.')
  }
  const serverTarget = options.arch === 'arm64' ? 'linux-arm64-glibc' : 'linux-x64-glibc'
  const downloadRelease = options.downloadRelease ?? downloadAndExtractTopodRelease
  const installBundle = options.installBundle ?? installTopodBundle
  const preflightSlot = options.preflight ?? preflightInstalledTopod
  const readBuildHash = options.readBuildHash ?? readRemoteTopodBuildHash
  const gcSlots = options.gcUnpinnedSlots ?? gcStandaloneTopodSlots
  const conn = cancellableTransport(options.conn, signal)
  let stagingDir: string | null = null
  let installedSlotDir: string | null = null

  try {
    const extracted = await downloadRelease({
      userDataPath: options.userDataPath,
      release: options.release,
      signal,
      onProgress: (percent) => options.onPercent(Math.min(90, percent))
    })
    stagingDir = extracted.stagingDir
    if (compareAppVersions(extracted.appVersion, options.release.version) !== 0) {
      throw new Error(
        `Downloaded archive version (${extracted.appVersion}) does not match requested release (${options.release.version}).`
      )
    }
    if (extracted.runtime !== installedTopodRuntime()) {
      throw new Error(
        `Update ${options.release.version} cannot be applied automatically because that release uses a different server runtime. Update this server manually.`
      )
    }
    options.onPercent(92)
    const target = { conn, host: options.host, remoteHome: options.userDataPath, signal }
    type Build = ExtractedNodeTopod | Exclude<typeof extracted, { runtime: 'node' }>
    const slotDirOf = (build: Build): string =>
      computeRemoteInstallDir(TOPOD_INSTALL_MODEL, options.userDataPath, build.fullVersion, 'posix')
    const install = async (build: Build): Promise<void> => {
      installedSlotDir = slotDirOf(build)
      await installBundle(
        {
          conn,
          host: options.host,
          localTopodDir: build.topodDir,
          target: serverTarget,
          nodeRuntimeArchive: () => Promise.reject(new Error('Bundled Node runtime required.')),
          bundledNodeExecutablePath: build.bundledNodeExecutablePath,
          expectedNodeSha256: build.nodeSha256,
          expectedNodeVersion: build.nodeVersion,
          requiredArtifacts: topodCoreArtifacts(build.runtime),
          skipExecutableChmod: true,
          signal
        },
        build.fullVersion,
        installedSlotDir
      )
    }
    const qualify = (build: Build): ReturnType<typeof preflightInstalledTopod> =>
      preflightSlot({
        conn,
        host: options.host,
        remoteInstallDir: slotDirOf(build),
        probeDaemonsUnder: options.userDataPath,
        fullVersion: build.fullVersion,
        expectedRuntimeIdentity: topodReleaseRuntimeIdentity(build),
        recordStartupQualification: true,
        signal
      })
    const underFence = <T>(run: () => Promise<T>): Promise<T | null> =>
      withTopodActivationLock<T | null>(target, run, () => null)
    /** Node goes in and proves it loads first, so a Bun build never runs without a way back. */
    const stageBun = async (
      bun: Exclude<typeof extracted, { runtime: 'node' }>
    ): Promise<{ build: Build; preflight: Awaited<ReturnType<typeof qualify>> }> => {
      const { fallback, bunVersion } = bun
      const record = await readTopodActivationRecordStrict(target)
      const before = await readTopodRuntimeFallbackState(target)
      if (!fallback || !bunVersion) {
        // A server first installed from a Bun download never had a Node partner to lose.
        if (before && !topodRuntimePairOf(before, record.active)) {
          await install(bun)
          return { build: bun, preflight: await qualify(bun) }
        }
        throw new Error(
          `Update ${options.release.version} cannot be applied automatically because that release carries no Node server to fall back to. Update this server manually.`
        )
      }
      await install(fallback)
      const node = { build: fallback, preflight: await qualify(fallback) }
      if (!before || !mayRunTopodOnBun(before, bunVersion)) {
        return node
      }
      await install(bun)
      const pair = { bun: bun.fullVersion, node: fallback.fullVersion, bunRuntime: bunVersion }
      const paired = await underFence(() => recordTopodRuntimePair(target, pair))
      if (paired === null) {
        throw new Error('Another update or recovery is running on this server. Try again.')
      }
      if (!paired) {
        return node
      }
      try {
        return { build: bun, preflight: await qualify(bun) }
      } catch (error) {
        signal?.throwIfAborted()
        // No answer proves nothing about this Bun, so only this update goes to Node.
        if (!(error instanceof TopodPreflightUnansweredError)) {
          const reason = `It failed its load check: ${errorMessage(error)}`
          await underFence(() =>
            noteTopodBunFailure(target, bun.fullVersion, { kind: 'conclusive', reason }, () => {})
          )
        }
        return node
      }
    }
    let staged: { build: Build; preflight: Awaited<ReturnType<typeof qualify>> }
    if (extracted.runtime === 'node') {
      await install(extracted)
      options.onPercent(96)
      staged = { build: extracted, preflight: await qualify(extracted) }
    } else {
      staged = await stageBun(extracted)
    }
    const { build, preflight } = staged
    const remoteDir = slotDirOf(build)
    // Refused here, while the incumbent still serves: this build would not wait for the cutover's commit.
    if (!topodCandidateAwaitsCommit(preflight.candidateCommit)) {
      throw new Error(
        `Update ${options.release.version} cannot be applied automatically because that release does not support supervised updates. Update this server manually.`
      )
    }
    const candidateDaemonProtocol = preflight.daemonProtocol ?? null
    await assertTopodTerminalRestartSafe({
      targetVersion: options.release.version,
      candidateDaemonProtocol,
      hostDaemonProtocols: preflight.liveDaemonProtocols,
      collectTerminalCensus: options.collectTerminalCensus,
      signal
    })
    const buildHash = await readBuildHash({ conn, host: options.host, signal }, remoteDir)
    signal?.throwIfAborted()
    return {
      fullVersion: build.fullVersion,
      appVersion: extracted.appVersion,
      buildHash,
      remoteDir,
      daemonProtocol: candidateDaemonProtocol,
      liveDaemonProtocols: preflight.liveDaemonProtocols
    }
  } catch (error) {
    if (installedSlotDir) {
      // The refused slot is unpinned here; a cancelled pass does nothing and a later one collects it.
      await gcSlots({
        userDataPath: options.userDataPath,
        host: options.host,
        installRoot: options.installRoot,
        conn,
        signal
      }).catch(() => undefined)
    }
    throw error
  } finally {
    if (stagingDir) {
      await rm(stagingDir, { recursive: true, force: true }).catch(() => undefined)
    }
  }
}
