// GC only topod-owned slots; pin active, rollback, live-daemon and journal versions, skipping collection when recovery state is unreadable.
import type { TopodHostTransport } from '../topod-host-transport'
import {
  execCommand,
  isUnconfirmedSshCommandTermination
} from '../../../ssh/remote-exec/remote-exec-command'
import { TOPOD_INSTALL_MODEL } from '../remote-install-model'
import { gcOldRemoteInstallVersions } from './remote-install-gc'
import {
  topodGcPinnedDirNames,
  topodInstallDirNames,
  type TopodActivationRecord
} from '../../activation/topod-activation-record'
import {
  TOPOD_NEVER_LAUNCHED,
  topodLivenessAnswerBlocksGc,
  topodLivenessProbeCommand
} from '../launch/topod-remote-launch'
import { gcRemoteNodeRuntimeStore } from './remote-node-runtime-store-gc'
import { topodRuntimePartnerPins } from '../../activation/topod-runtime-fallback-store'
import { readTopodGcTransactionPins } from '../../activation/topod-gc-transaction-pins'
import {
  isWindowsRemoteHost,
  joinRemotePath,
  type RemoteHostPlatform
} from '../../../ssh/remote-host/ssh-remote-platform'
import { RELAY_REMOTE_DIR } from '../remote-install-root'
import { topodWindowsHomeOpCommand } from '../topod-remote-windows-node'
import { quotePosixShell } from '#shared/shell/launch/shell-argument-quoting'
import { TOPOD_INSTALL_COMPLETE_FILENAME } from '#shared/remote-runtime/topod-distribution/topod-artifacts'
import { TOPOD_WINDOWS_LIVENESS_MANY_MARKER } from '../../host-state/topod-windows-host-script'
import { slotsWithRunningProcesses } from '../topod-slot-processes'

type TopodGcOptions = {
  conn: TopodHostTransport
  host: RemoteHostPlatform
  remoteHome: string
  currentDirAbsPath: string
  /** Holds the terminal daemons' records. */
  userDataDir: string
  record: TopodActivationRecord
  /** A live daemon can still execute an outgoing bundle no longer active or previous; keep its bytes. */
  liveDaemonVersion?: string | null
  /** Further versions something still executes from, such as older daemon generations. */
  extraPinnedVersions?: readonly string[]
  /** Also collect unpinned, idle partial slots whose install lock is open. */
  removeIncomplete?: boolean
  /** Current executable hashes both pin runtimes and authorize runtime-store GC. */
  nodeRuntimePins?: readonly string[]
  /** Keep complete builds staged this recently; another desktop's deferred update may still want its own. */
  keepStagedWithinDays?: number
  signal?: AbortSignal
}

/** True when no stale version dir was left behind (skipped, kept or unlistable ones make it false). */
export async function gcOldTopodVersions(options: TopodGcOptions): Promise<boolean> {
  const keepDays = options.keepStagedWithinDays
  if (keepDays !== undefined && isWindowsRemoteHost(options.host)) {
    // The Windows host script cannot date staged builds, so keep them all.
    return false
  }
  const transaction = await readTopodGcTransactionPins(options)
  if (transaction.state === 'keep-all') {
    console.warn('[topod-gc] An activation transaction is unreadable or unjournaled; skipping GC.')
    return false
  }
  let keptForNow = false
  const versionsClean = await gcOldRemoteInstallVersions(
    options.conn,
    TOPOD_INSTALL_MODEL,
    options.remoteHome,
    options.currentDirAbsPath,
    options.host,
    {
      pinnedDirNames: [
        ...topodGcPinnedDirNames(options.record, options.liveDaemonVersion),
        ...topodInstallDirNames(options.extraPinnedVersions ?? []),
        ...transaction.dirNames
      ],
      resolveExtraPinnedDirNames: async (candidates) => {
        const kept = isWindowsRemoteHost(options.host)
          ? await windowsLiveCandidates(options, candidates)
          : await posixKeptCandidates(options, candidates)
        keptForNow = kept === null || kept.length > 0
        const partners =
          kept && !isWindowsRemoteHost(options.host) ? await runtimePartnerPins(options) : []
        return kept && partners && [...kept, ...topodInstallDirNames(partners)]
      },
      isDirLive: (dir) => isTopodInstallDirLive(options, dir),
      ...(options.removeIncomplete ? { removeIncomplete: true } : {}),
      signal: options.signal
    }
  )
  // Remove slots before runtimes so their references are released first.
  if (options.nodeRuntimePins?.length) {
    await gcRemoteNodeRuntimeStore(options.conn, options.host, options.remoteHome, {
      currentPins: options.nodeRuntimePins,
      signal: options.signal
    })
  }
  // A slot kept for its age or a running daemon still needs pruning later.
  return versionsClean && !keptForNow
}

/** Null when unreadable, which keeps every candidate. */
async function runtimePartnerPins(options: TopodGcOptions): Promise<string[] | null> {
  try {
    return await topodRuntimePartnerPins(options, options.record)
  } catch (error) {
    if (isUnconfirmedSshCommandTermination(error)) {
      throw error
    }
    return null
  }
}

/** True unless the slot's topod is proven not running from `dir`. */
export async function isTopodInstallDirLive(
  options: Pick<TopodGcOptions, 'conn' | 'host' | 'signal'>,
  dir: string
): Promise<boolean> {
  try {
    const probe = await execCommand(options.conn, topodLivenessProbeCommand(options.host, dir), {
      wrapCommand: options.host.commandDialect !== 'powershell',
      signal: options.signal
    })
    return topodLivenessAnswerBlocksGc(probe)
  } catch (error) {
    if (isUnconfirmedSshCommandTermination(error)) {
      throw error
    }
    // Failed probes cannot prove the tree is idle.
    return true
  }
}

/** Recently staged builds, and slots an older daemon or terminal host still runs from: readiness names only the newest daemon. */
async function posixKeptCandidates(
  options: TopodGcOptions,
  candidates: readonly string[]
): Promise<readonly string[] | null> {
  const days = options.keepStagedWithinDays
  const recent = days === undefined ? [] : await recentlyStagedCandidates(options, candidates, days)
  const running = recent && (await slotsWithRunningProcesses(options, candidates))
  return recent && running && [...recent, ...running]
}

/** Screens all candidates together. Null means unknown host state and keeps every candidate; otherwise pin anything not proven dead. */
async function windowsLiveCandidates(
  options: TopodGcOptions,
  candidates: readonly string[]
): Promise<readonly string[] | null> {
  const dirs = candidates.map((name) =>
    joinRemotePath(options.host, options.remoteHome, RELAY_REMOTE_DIR, name)
  )
  let output: string
  try {
    output = await execCommand(
      options.conn,
      topodWindowsHomeOpCommand(options.host, options.remoteHome, 'liveness-many', [
        options.userDataDir,
        options.currentDirAbsPath,
        ...dirs
      ]),
      { wrapCommand: false, signal: options.signal }
    )
  } catch (error) {
    if (isUnconfirmedSshCommandTermination(error)) {
      throw error
    }
    return null
  }
  const line = output
    .split(/\r?\n/u)
    .map((candidate) => candidate.trim())
    .find((candidate) => candidate.startsWith(`${TOPOD_WINDOWS_LIVENESS_MANY_MARKER} `))
  const states = line?.slice(TOPOD_WINDOWS_LIVENESS_MANY_MARKER.length + 1).split(',') ?? []
  if (states.length !== candidates.length) {
    return null
  }
  return candidates.filter(
    (_name, index) => states[index] !== 'DEAD' && states[index] !== TOPOD_NEVER_LAUNCHED
  )
}

/** Null on any failure or unanswerable date, which keeps every candidate. */
async function recentlyStagedCandidates(
  options: TopodGcOptions,
  candidates: readonly string[],
  days: number
): Promise<readonly string[] | null> {
  if (!Number.isInteger(days) || days < 1) {
    return null
  }
  const checks = candidates.map((name) => {
    const marker = quotePosixShell(
      joinRemotePath(
        options.host,
        options.remoteHome,
        RELAY_REMOTE_DIR,
        name,
        TOPOD_INSTALL_COMPLETE_FILENAME
      )
    )
    // A find without -mtime must read as unknown, not as an old build.
    return (
      `if [ ! -e ${marker} ]; then :; elif recent=$(find ${marker} -mtime -${days} 2>/dev/null); then ` +
      `if [ -n "$recent" ]; then echo RECENT ${quotePosixShell(name)}; fi; else echo ERR; fi;`
    )
  })
  try {
    const output = await execCommand(options.conn, `${checks.join(' ')} echo ${RECENT_DONE}`, {
      signal: options.signal
    })
    const lines = output.split('\n').map((line) => line.trim())
    if (!lines.includes(RECENT_DONE) || lines.includes('ERR')) {
      return null
    }
    return candidates.filter((name) => lines.includes(`RECENT ${name}`))
  } catch (error) {
    if (isUnconfirmedSshCommandTermination(error)) {
      throw error
    }
    return null
  }
}

const RECENT_DONE = 'TOPOD_RECENT_STAGED_DONE'
