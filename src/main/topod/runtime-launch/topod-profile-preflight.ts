import { z } from 'zod'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { preflightProfileStateRuntime } from '../../persistence/profile-state/startup/profile-state-runtime-preflight'
import {
  TOPOD_ARTIFACT_IDENTITY_MESSAGE,
  TOPOD_ARTIFACTS_ALTERED_MESSAGE,
  TOPOD_RECORD_STARTUP_QUALIFICATION_ENV,
  TOPOD_STARTUP_PREFLIGHT_FLAG,
  TOPOD_PROFILE_PREFLIGHT_TIMEOUT_MS,
  parseTopodProfilePreflight,
  topodProfilePreflightResponseSchema,
  type TopodPreflightRuntimeIdentity,
  type TopodProfilePreflightResponse
} from '../../../shared/remote-runtime/topod-distribution/topod-profile-preflight'
import { readTopodArtifactIdentity } from '../artifact-slots/topod-artifact-identity'
import { TOPOD_EXIT_CONFIGURATION } from '../serve-startup/topod-configuration-exit'
import {
  TOPOD_SERVER_ENTRY_FILENAME,
  TOPOD_VERSION_FILENAME
} from '../../../shared/remote-runtime/topod-distribution/topod-artifacts'
import { TOPOD_CANDIDATE_COMMIT_PROOF } from '../../../shared/remote-runtime/serve-supervisor/topod-supervised-update-handoff'
import { TOPOD_NODE_RUNTIME_IDENTITY } from '../../../shared/remote-runtime/topod-distribution/topod-node-runtime-identity'
import { isBunCompiledExecutable } from '../../../shared/runtime/bun-compiled-executable'
import { deleteEnvKeys } from '../../../shared/runtime/install-sibling-require'
import { runProcess } from '@topo/process-host'
import { preflightTopodNativeRuntime } from '../native-runtime/topod-runtime-native-preflight'
import { topodCompileCacheEnv } from './topod-compile-cache'
import {
  consumeTopodStartupQualification,
  discardTopodStartupQualification,
  isQualifiableTopodSlot,
  topodStartupQualificationKey,
  topodStartupQualificationUnchangedBy,
  recordTopodStartupQualification
} from './topod-startup-qualification'
import {
  isRunningAsBundledTopodRuntime,
  TopodBundledRuntimeError,
  resolveBundledTopodSlot
} from './topod-bundled-runtime'

let pendingQualification: { directory: string; key: string } | null = null
// The last marker write; recording fails open, so it never rejects.
let markerRecording: Promise<void> = Promise.resolve()

/** Qualify packaged startup before touching profile indexes, data-root locks or imports. */
export async function preflightBundledTopodStartup(): Promise<boolean> {
  const directory = resolveBundledTopodSlot()
  if (!isRunningAsBundledTopodRuntime(directory)) {
    return false
  }
  const identity = await readInstalledVersion(directory)
  // Windows' child also proves the process identity table, which depends on host services.
  const key =
    process.platform === 'win32' || !(await isQualifiableTopodSlot(directory))
      ? null
      : await topodStartupQualificationKey(directory, identity).catch(() => null)
  if (key && (await consumeTopodStartupQualification(directory, key))) {
    pendingQualification = { directory, key }
    return true
  }
  try {
    await runStartupPreflightChild(directory, identity)
  } catch (error) {
    if (key) {
      await discardTopodStartupQualification(directory)
    }
    throw error
  }
  pendingQualification = key ? { directory, key } : null
  return false
}

/** node-pty failed to load at spawn: the next launch must re-probe and report why. */
export async function discardBundledTopodStartupQualification(): Promise<void> {
  pendingQualification = null
  // A record still renaming its marker into place would recreate it after an earlier unlink.
  await markerRecording
  const directory = resolveBundledTopodSlot()
  if (process.platform !== 'win32' && (await isQualifiableTopodSlot(directory))) {
    await discardTopodStartupQualification(directory)
  }
}

/** A launch whose node-pty probe did not pass must not let the next one skip either probe. */
export function forgetBundledTopodStartupQualification(): void {
  pendingQualification = null
}

function currentTopodPreflightRuntimeIdentity(): TopodPreflightRuntimeIdentity {
  return isBunCompiledExecutable()
    ? { runtime: 'bun', runtimeVersion: process.versions.bun ?? process.versions.node }
    : TOPOD_NODE_RUNTIME_IDENTITY
}

async function runStartupPreflightChild(directory: string, identity: string): Promise<void> {
  const nonce = randomUUID()
  const compiled = isBunCompiledExecutable()
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    TOPO_BACKGROUND_LAUNCH: '1',
    ...topodCompileCacheEnv(directory)
  }
  if (compiled) {
    deleteEnvKeys(env, ['BUN_BE_BUN', 'BUN_OPTIONS'])
  }
  // Keep disposable SQLite ownership and native state out of the serving process.
  const result = await runProcess({
    program: process.execPath,
    args: compiled
      ? [TOPOD_STARTUP_PREFLIGHT_FLAG, nonce]
      : [join(directory, TOPOD_SERVER_ENTRY_FILENAME), TOPOD_STARTUP_PREFLIGHT_FLAG, nonce],
    // Reuse the serving runtime code cache for this identical bundle.
    env,
    timeoutMs: TOPOD_PROFILE_PREFLIGHT_TIMEOUT_MS,
    maxOutputBytes: 64 * 1024,
    terminationBarrier: true
  })
  if (result.code !== 0 || result.timedOut || result.outputTruncated) {
    const Failure = result.code === TOPOD_EXIT_CONFIGURATION ? TopodBundledRuntimeError : Error
    throw new Failure(`The bundled Topo runtime failed readiness: ${result.stderr}`)
  }
  try {
    parseTopodProfilePreflight(
      result.stdout,
      nonce,
      currentTopodPreflightRuntimeIdentity(),
      identity
    )
  } catch (cause) {
    throw new TopodBundledRuntimeError(TOPOD_ARTIFACT_IDENTITY_MESSAGE, { cause })
  }
}

/** Call once readiness is published: only a launch that got there lets the next one skip. */
export async function confirmBundledTopodStartupQualified(): Promise<void> {
  const qualified = pendingQualification
  pendingQualification = null
  if (qualified) {
    markerRecording = recordTopodStartupQualification(qualified.directory, qualified.key)
    await markerRecording
  }
}

export async function runTopodProfilePreflight(
  nonce: string | undefined,
  options: { nativeFeatures?: boolean; servedUserDataPath?: string } = {}
): Promise<void> {
  const checkedNonce = z.string().uuid().parse(nonce)
  const directory = resolveBundledTopodSlot()
  // Host Node rollback launchers do not serve the bundled slot.
  const bundled = isRunningAsBundledTopodRuntime(directory)
  const fullCheck = async () => {
    let artifactVersion: string
    try {
      artifactVersion = await readTopodArtifactIdentity(directory)
    } catch (cause) {
      throw new TopodBundledRuntimeError(TOPOD_ARTIFACTS_ALTERED_MESSAGE, {
        cause
      })
    }
    const result = await preflightProfileStateRuntime()
    if (bundled) {
      await preflightTopodNativeRuntime(options)
    }
    return { artifactVersion, result }
  }
  // A stager asks the candidate itself to vouch for the slot it just fully checked.
  const installed =
    options.nativeFeatures === true &&
    process.env[TOPOD_RECORD_STARTUP_QUALIFICATION_ENV] === '1' &&
    process.platform !== 'win32' &&
    (await isQualifiableTopodSlot(directory)) &&
    bundled
      ? await readInstalledVersion(directory)
      : null
  const { value, key } =
    installed === null
      ? { value: await fullCheck(), key: null }
      : await topodStartupQualificationUnchangedBy(directory, installed, fullCheck)
  const { artifactVersion, result } = value
  const startupQualified = key !== null && artifactVersion === installed
  if (startupQualified) {
    await recordTopodStartupQualification(directory, key)
  }
  const runtimeIdentity = isBunCompiledExecutable()
    ? { runtime: 'bun' as const, runtimeVersion: process.versions.bun ?? process.versions.node }
    : { runtime: 'node' as const, runtimeVersion: process.versions.node }
  const servedDaemonProbe =
    options.servedUserDataPath === undefined
      ? null
      : await readServedDaemonProbe(options.servedUserDataPath)
  const response: TopodProfilePreflightResponse = {
    type: 'topo_profile_state_ready',
    nonce: checkedNonce,
    ...runtimeIdentity,
    artifactVersion,
    ...result,
    ...(servedDaemonProbe === null ? {} : servedDaemonProbe),
    candidateCommit: TOPOD_CANDIDATE_COMMIT_PROOF,
    ...(startupQualified ? { startupQualified } : {})
  }
  console.log(JSON.stringify(response))
}

/** The served data root, never this probe's own, decides which daemons a restart must reach. */
async function readServedDaemonProbe(servedUserDataPath: string): Promise<{
  liveDaemonProtocols: number[] | null
  daemonProtocol?: { protocolVersion: number; previousProtocolVersions: number[] }
}> {
  // A failed probe leaves the crossing unverifiable; it must not fail the candidate itself.
  try {
    // Import lazily: startup preflight loads this module and needs no daemon code.
    const [{ listLiveDaemonProtocols }, { daemonRuntimeDirFor }, protocol] = await Promise.all([
      import('../../daemon/launch/daemon-generation-liveness'),
      import('../../daemon/endpoint/publication/daemon-runtime-dir'),
      import('../../daemon/protocol/daemon-protocol-version')
    ])
    const daemonProtocol = {
      protocolVersion: protocol.PROTOCOL_VERSION,
      previousProtocolVersions: [...protocol.PREVIOUS_DAEMON_PROTOCOL_VERSIONS]
    }
    const liveDaemonProtocols = await listLiveDaemonProtocols(
      daemonRuntimeDirFor(servedUserDataPath),
      [protocol.PROTOCOL_VERSION, ...protocol.PREVIOUS_DAEMON_PROTOCOL_VERSIONS]
    ).catch(() => null)
    return { liveDaemonProtocols, daemonProtocol }
  } catch {
    return { liveDaemonProtocols: null }
  }
}

async function readInstalledVersion(directory: string): Promise<string> {
  try {
    return topodProfilePreflightResponseSchema.shape.artifactVersion.parse(
      (await readFile(join(directory, TOPOD_VERSION_FILENAME), 'utf8')).trim()
    )
  } catch (cause) {
    throw new TopodBundledRuntimeError(
      'The installed Topo artifact version is missing or invalid',
      {
        cause
      }
    )
  }
}
