import { errorMessage } from '#shared/errors/error-message'
import { updateDelayDaysToMs } from '#shared/updater/update-delay'
import type { UpdateStatus } from '#shared/updater/update-status-types'
import type { RemoteServerUpdateScheduleHost } from '../../runtime/hosts/management/remote-server-updater'
import type { TopodReleaseCheckAnswer } from './topod-release-check'
import { isSameTopodRelease, type TopodReleaseTarget } from './topod-release-source'
import type { StagedTopodCandidate } from './topod-remote-updater-staging'

/** How long the server must have been quiet, at two looks or more, before a restart. */
export const QUIET_BEFORE_RESTART_MS = 5 * 60_000

/** `none`: nothing to do until the next check. `held`: wait for the server to be quiet. */
export type TopodSelfUpdateStep = 'none' | 'held' | 'failed'

export type TopodStagedRelease = StagedTopodCandidate & { release: TopodReleaseTarget }

/** The updater every client shares; clients may use it at any await below. */
export type TopodSelfUpdatePorts = {
  isOperating: () => boolean
  getStatus: () => UpdateStatus
  setStatus: (status: UpdateStatus) => void
  getOffered: () => TopodReleaseTarget | null
  getStaged: () => TopodStagedRelease | null
  /** The newest stable release old enough for this delay. */
  checkNewest: (delayMs: number) => Promise<TopodReleaseCheckAnswer>
  showCheckAnswer: (answer: TopodReleaseCheckAnswer) => void
  publishedAtMs: (tag: string) => Promise<number | null>
  download: (release: TopodReleaseTarget) => Promise<void>
  install: (staged: TopodStagedRelease, isStillQuiet: () => Promise<boolean>) => Promise<void>
}

/** Finds the newest stable release and restarts onto it once nobody would notice. */
export function createTopodSelfUpdate(
  host: RemoteServerUpdateScheduleHost,
  updater: TopodSelfUpdatePorts,
  /** Failed here before and were rolled back; only a person tries them again. */
  failedVersions: ReadonlySet<string>
): {
  check: (options: { keepFailure: boolean }) => Promise<boolean>
  install: () => Promise<TopodSelfUpdateStep>
} {
  // Only what this server's own check found: a client may offer or stage a version it pinned.
  let chosen: TopodReleaseTarget | null = null
  /** The last release its own check found, which a newer one replaces even once it is downloaded. */
  let found: TopodReleaseTarget | null = null
  let quietSince: number | null = null
  const publishedAt = new Map<string, number>()

  /** Anything a client did meanwhile wins, and a failed check changes nothing. */
  const check = async ({ keepFailure }: { keepFailure: boolean }): Promise<boolean> => {
    const before = updater.getStatus()
    if (updater.isOperating() || (keepFailure && before.state === 'error')) {
      return true
    }
    const answer = await updater.checkNewest(updateDelayDaysToMs(host.delayDays()))
    if (answer.status.state === 'error') {
      return false
    }
    if (updater.isOperating()) {
      return true
    }
    const staged = updater.getStaged()
    if (staged && answer.release && isSameTopodRelease(staged.release, answer.release)) {
      chosen = found = answer.release
      return true
    }
    if (staged && !answer.release) {
      // The release was withdrawn: a person may still install it, this server doesn't.
      chosen = null
      return true
    }
    // The newest release wins, except over a version a client picked instead of the newest.
    const replaceable =
      !staged ||
      (found !== null && isSameTopodRelease(staged.release, found) && host.installsEnabled())
    if (replaceable && updater.getStatus() === before) {
      chosen = answer.release
      found = answer.release ?? found
      updater.showCheckAnswer(answer)
    }
    return true
  }

  const isOldEnough = async ({ tag }: TopodReleaseTarget): Promise<boolean> => {
    const delayMs = updateDelayDaysToMs(host.delayDays())
    if (delayMs === 0) {
      return true
    }
    const at = publishedAt.get(tag) ?? (await updater.publishedAtMs(tag))
    if (at === null) {
      return false
    }
    publishedAt.set(tag, at)
    return Date.now() - at >= delayMs
  }

  const step = async (): Promise<TopodSelfUpdateStep> => {
    const release = chosen
    if (!release || failedVersions.has(release.version) || !host.installsEnabled()) {
      return 'none'
    }
    if (updater.isOperating()) {
      return 'held'
    }
    if (!(await isOldEnough(release)) || !host.installsEnabled()) {
      return 'none'
    }
    const offered = updater.getOffered()
    if (
      !updater.isOperating() &&
      updater.getStatus().state === 'available' &&
      offered &&
      isSameTopodRelease(offered, release)
    ) {
      await updater.download(release)
      if (!updater.getStaged()) {
        // Nobody asked for this download, so clients keep seeing the offer rather than its failure.
        updater.setStatus({ state: 'available', version: release.version, changelog: null })
        return 'failed'
      }
    }
    const staged = updater.getStaged()
    if (
      !staged ||
      !isSameTopodRelease(staged.release, release) ||
      updater.getStatus().state !== 'downloaded'
    ) {
      return updater.isOperating() ? 'held' : 'none'
    }
    if (!(await host.isQuiet())) {
      quietSince = null
      return 'held'
    }
    quietSince ??= performance.now()
    if (
      performance.now() - quietSince < QUIET_BEFORE_RESTART_MS ||
      updater.isOperating() ||
      updater.getStaged() !== staged
    ) {
      return 'held'
    }
    try {
      console.warn(`[topod] Nothing is running; restarting to update to ${staged.appVersion}`)
      await updater.install(
        staged,
        async () =>
          (await isOldEnough(release)) &&
          (await host.isQuiet()) &&
          !host.hasWork() &&
          host.installsEnabled()
      )
      return 'none'
    } catch (error) {
      console.warn('[topod] Could not install the update by itself:', errorMessage(error))
      // Clients keep what they saw before this server tried; a build that went missing is offered again.
      updater.setStatus(
        updater.getStaged() === staged
          ? { state: 'downloaded', version: staged.appVersion }
          : { state: 'available', version: release.version, changelog: null }
      )
      return 'failed'
    }
  }

  return {
    check,
    install: async () => {
      const taken = await step()
      if (taken !== 'held') {
        quietSince = null
      }
      return taken
    }
  }
}
