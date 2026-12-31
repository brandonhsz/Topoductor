/** Which build a supervised server returns to when an update it committed keeps crashing. */
import { createHash, randomUUID } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { cp, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { TOPOD_INSTALL_COMPLETE_FILENAME } from '#shared/remote-runtime/topod-distribution/topod-artifacts'
import type { TopodPendingActivationIntent } from '#shared/remote-runtime/serve-supervisor/topod-supervised-update-handoff'
import type { TopodActivationRecord } from '../../../../main/managed-server/activation/topod-activation-record'
import {
  computeRemoteInstallDir,
  TOPOD_INSTALL_MODEL,
  readTopodActivationRecordStrict,
  readRemoteTopodBuildHash
} from '../../../../main/managed-server/topod-serve-update-runtime'
import {
  resolveSupervisedTopodSlot,
  type SupervisedTopodBootOptions
} from './serve-topod-slot-resolution'
import { baseOutranksActiveSlot } from './serve-topod-slot-selection'
import { readSupervisedTopodBase, type SupervisedTopodBase } from './serve-topod-supervised-base'
import { isGoingBack } from './serve-topod-pending-intent'
import { resolveTopodSlotRuntime } from './serve-topod-pinned-runtime'

/** A build that served this long did not break because of the update to it. */
const GO_BACK_WINDOW_MS = 7 * 24 * 60 * 60_000

type TopodGoBack =
  | { kind: 'request'; intent: TopodPendingActivationIntent }
  /** The server was not updated recently, so no earlier build would do better. */
  | { kind: 'not-an-update' }
  | { kind: 'refused'; reason: string }

/** The same request an update makes, for the build the failing one replaced, installed as a slot. */
export async function requestTopodGoBack(
  options: SupervisedTopodBootOptions,
  now = Date.now()
): Promise<TopodGoBack> {
  const target = { conn: options.conn, host: options.host, remoteHome: options.userDataPath }
  const record = await readTopodActivationRecordStrict(target)
  const base = await readSupervisedTopodBase(options.appRoot, options.userDataPath)
  const fromVersion = record.activeAppVersion
  if (
    !base ||
    !record.active ||
    !fromVersion ||
    !record.activatedAt ||
    now - Date.parse(record.activatedAt) > GO_BACK_WINDOW_MS ||
    baseOutranksActiveSlot(base, record) ||
    !isGoingBack(record.previous ? record.previousAppVersion : base.appVersion, fromVersion)
  ) {
    return { kind: 'not-an-update' }
  }
  const before = await predecessorSlot(options, record, base)
  if ('reason' in before) {
    return { kind: 'refused', reason: before.reason }
  }
  return {
    kind: 'request',
    intent: {
      schemaVersion: 1,
      candidateVersion: before.version,
      candidateAppVersion: before.appVersion,
      buildHash: await readRemoteTopodBuildHash(target, before.slotDir),
      fromVersion,
      requestedAt: new Date(now).toISOString(),
      incumbentPid: process.pid,
      goingBack: true
    }
  }
}

type Predecessor = { version: string; appVersion: string; slotDir: string }

async function predecessorSlot(
  options: SupervisedTopodBootOptions,
  record: TopodActivationRecord,
  base: SupervisedTopodBase
): Promise<Predecessor | { reason: string }> {
  if (record.previous) {
    let lacks = ''
    const slot = record.previousAppVersion
      ? await resolveSupervisedTopodSlot(
          options,
          record.previous,
          record.previousAppVersion,
          (what) => (lacks = what)
        )
      : null
    return (
      slot ?? {
        reason: `the previous build ${record.previous} is missing ${lacks || 'its version'}.`
      }
    )
  }
  const { topodVersion, dir } = await base.build()
  if (
    record.previousBase?.topodVersion !== topodVersion ||
    record.previousBase.buildHash !== (await readRemoteTopodBuildHash(options, dir))
  ) {
    return { reason: 'the installed Topo is no longer the build this update replaced.' }
  }
  return installBaseAsSlot(options, { topodVersion, dir, appVersion: base.appVersion })
}

/** A switch commits a slot by name, so the installed build is copied into one. Its own files stay untouched. */
async function installBaseAsSlot(
  options: SupervisedTopodBootOptions,
  base: { topodVersion: string; dir: string; appVersion: string }
): Promise<Predecessor | { reason: string }> {
  const { topodVersion: version, appVersion, dir } = base
  const resolve = (): ReturnType<typeof resolveSupervisedTopodSlot> =>
    resolveSupervisedTopodSlot(options, version, appVersion, () => {})
  const installed = await resolve()
  if (installed) {
    return installed
  }
  const slotDir = computeRemoteInstallDir(TOPOD_INSTALL_MODEL, options.userDataPath, version)
  const runtime = await resolveTopodSlotRuntime(options, dir)
  if (!runtime) {
    return { reason: 'the installed Topo is missing the runtime it needs.' }
  }
  const staged = `${slotDir}.${randomUUID()}.tmp`
  try {
    if (runtime.nodeSha256) {
      await installNodeBeside(dirname(dir), dirname(slotDir), runtime.nodeSha256)
    }
    await cp(dir, staged, { recursive: true, verbatimSymlinks: true })
    await writeFile(join(staged, TOPOD_INSTALL_COMPLETE_FILENAME), '')
    // Whatever is there was not usable.
    await rm(slotDir, { recursive: true, force: true })
    await rename(staged, slotDir)
  } finally {
    await rm(staged, { recursive: true, force: true })
  }
  return (await resolve()) ?? { reason: 'the installed Topo could not be copied.' }
}

/** Both layouts keep a build's Node beside it, under the same name; other slots there may use it too. */
async function installNodeBeside(from: string, to: string, sha256: string): Promise<void> {
  const name = join('runtimes', `node-${sha256}`)
  const installed = join(to, name)
  if ((await sha256File(join(installed, 'bin', 'node'))) === sha256) {
    return
  }
  const staged = `${installed}.${randomUUID()}.tmp`
  try {
    await cp(join(from, name), staged, { recursive: true, verbatimSymlinks: true })
    // Only a copy that was cut off, or damaged, is ever here.
    await rm(installed, { recursive: true, force: true })
    await rename(staged, installed)
  } finally {
    await rm(staged, { recursive: true, force: true })
  }
}

async function sha256File(path: string): Promise<string | null> {
  try {
    const hash = createHash('sha256')
    await pipeline(createReadStream(path), hash)
    return hash.digest('hex')
  } catch {
    return null
  }
}
