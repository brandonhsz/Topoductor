/** The server asks for a cutover by leaving an intent and exiting cleanly; anything else that ends it is a failed install the next server must report. */
import { existsSync } from 'node:fs'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { compareAppVersions, isValidAppVersion } from '#shared/app-lifecycle/identity/app-version'
import { SINGLE_INSTANCE_ALREADY_RUNNING_EXIT_CODE } from '#shared/app-lifecycle/launch/single-instance-exit-code'
import {
  topodPendingActivationPath,
  topodUpdateNoticePath,
  parseTopodPendingActivationIntent,
  type TopodPendingActivationIntent,
  type TopodUpdateFailureNotice
} from '#shared/remote-runtime/serve-supervisor/topod-supervised-update-handoff'

/** An update only ever moves forward, so an older candidate is a server going back. */
export function isGoingBack(
  candidateAppVersion: string | null | undefined,
  fromVersion: string | null | undefined
): boolean {
  return (
    isValidAppVersion(candidateAppVersion ?? '') &&
    isValidAppVersion(fromVersion ?? '') &&
    compareAppVersions(candidateAppVersion ?? '', fromVersion ?? '') < 0
  )
}

export type ServeChildExit = {
  pid: number | null
  code: number | null
  signal: NodeJS.Signals | null
}

function isProcessGone(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return false
  } catch (error) {
    return error instanceof Error && 'code' in error && error.code === 'ESRCH'
  }
}

export async function writeTopodUpdateFailureNotice(
  userDataPath: string,
  targetVersion: string,
  message: string
): Promise<void> {
  const path = topodUpdateNoticePath(userDataPath)
  const tempPath = `${path}.${process.pid}.tmp`
  const notice: TopodUpdateFailureNotice = {
    schemaVersion: 1,
    failurePhase: 'install',
    targetVersion,
    message,
    failedAt: new Date().toISOString()
  }
  await mkdir(dirname(path), { recursive: true, mode: 0o700 })
  await writeFile(tempPath, `${JSON.stringify(notice, null, 2)}\n`, { mode: 0o600 })
  await rename(tempPath, path)
}

export function clearTopodUpdateFailureNotice(userDataPath: string): Promise<void> {
  return rm(topodUpdateNoticePath(userDataPath), { force: true })
}

/** Asks for the same update again with the Node build, on behalf of the server that has already exited. */
export async function writePendingTopodActivationIntent(
  userDataPath: string,
  intent: TopodPendingActivationIntent
): Promise<void> {
  const path = topodPendingActivationPath(userDataPath)
  const tempPath = `${path}.${process.pid}.tmp`
  await writeFile(tempPath, `${JSON.stringify(intent, null, 2)}\n`, { mode: 0o600 })
  await rename(tempPath, path)
}

export function consumePendingTopodActivationIntent(userDataPath: string): Promise<void> {
  return rm(topodPendingActivationPath(userDataPath), { force: true })
}

/** The notice lands before the intent goes, so a crash between the two reports the failure again rather than never. */
export async function refusePendingTopodActivationIntent(
  userDataPath: string,
  intent: TopodPendingActivationIntent,
  why: string
): Promise<void> {
  // The notice a server going back leaves names the build that failed, not the one it returns to.
  if (!intent.goingBack) {
    await writeTopodUpdateFailureNotice(
      userDataPath,
      intent.candidateAppVersion,
      `Update to ${intent.candidateAppVersion} was not installed: ${why}`
    )
  }
  await consumePendingTopodActivationIntent(userDataPath)
}

/** The next server reads the notice only once, at startup; a reason the failed cutover left itself is more exact and stays. */
export async function reportInterruptedTopodUpdate(
  userDataPath: string,
  targetVersion: string,
  message: string
): Promise<void> {
  if (!existsSync(topodUpdateNoticePath(userDataPath))) {
    await writeTopodUpdateFailureNotice(userDataPath, targetVersion, message)
  }
  await consumePendingTopodActivationIntent(userDataPath)
}

/** A request whose server is gone is stale; while that server lives, its supervisor may still act on it. */
export async function reportAbandonedTopodActivationIntent(userDataPath: string): Promise<void> {
  const raw = await readFile(topodPendingActivationPath(userDataPath), 'utf8').catch(() => null)
  const intent = raw === null ? null : parseTopodPendingActivationIntent(raw)
  if (intent && isProcessGone(intent.incumbentPid)) {
    await reportInterruptedTopodUpdate(
      userDataPath,
      intent.candidateAppVersion,
      `Update to ${intent.candidateAppVersion} was not installed: the server that requested it stopped first.`
    )
  }
}

/** Honors an intent only for the exact server that wrote it and then exited cleanly by itself. */
export async function claimPendingTopodActivationIntent(options: {
  userDataPath: string
  exit: ServeChildExit
  isStopped: () => boolean
}): Promise<
  | { kind: 'intent'; intent: TopodPendingActivationIntent }
  | { kind: 'none' }
  | { kind: 'interrupted' }
> {
  const { userDataPath, exit } = options
  // A standby child that lost the profile lock never owns the serving server's intent.
  if (exit.code === SINGLE_INSTANCE_ALREADY_RUNNING_EXIT_CODE) {
    return { kind: 'none' }
  }
  const raw = await readFile(topodPendingActivationPath(userDataPath), 'utf8').catch(() => null)
  if (raw === null) {
    return { kind: 'none' }
  }
  const intent = parseTopodPendingActivationIntent(raw)
  if (!intent) {
    // Unreadable, so there is no target version to report against.
    await consumePendingTopodActivationIntent(userDataPath)
    return { kind: 'none' }
  }
  if (exit.pid !== intent.incumbentPid) {
    // Another server's request: stale once that server is gone, untouched while it may still act on it.
    if (isProcessGone(intent.incumbentPid)) {
      await refusePendingTopodActivationIntent(
        userDataPath,
        intent,
        'the server that requested it stopped first.'
      )
    }
    return { kind: 'none' }
  }
  if (exit.signal || exit.code !== 0) {
    const how = exit.signal
      ? `was ended by ${exit.signal}`
      : `exited with code ${String(exit.code)}`
    await refusePendingTopodActivationIntent(
      userDataPath,
      intent,
      `the server ${how} before the cutover.`
    )
    return { kind: 'none' }
  }
  if (options.isStopped()) {
    await refusePendingTopodActivationIntent(
      userDataPath,
      intent,
      'the server was stopped before the cutover.'
    )
    return { kind: 'interrupted' }
  }
  return { kind: 'intent', intent }
}
