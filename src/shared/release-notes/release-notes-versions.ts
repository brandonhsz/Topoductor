import {
  compareAppVersions,
  isPrereleaseAppVersion,
  isValidAppVersion
} from '../app-lifecycle/identity/app-version'

export type ReleaseNotesLaunchDecision =
  /** Open the modal for everything after `fromVersion`, up to the running version. */
  | { action: 'show'; fromVersion: string }
  /** Save the running version as seen without showing anything. */
  | { action: 'record' }
  | { action: 'none' }

/** Whether this launch owes the "Topo se actualizó" modal. */
export function decideReleaseNotesOnLaunch(input: {
  currentVersion: string
  lastSeenVersion: string | undefined
  showOnUpdate: boolean | undefined
}): ReleaseNotesLaunchDecision {
  const { currentVersion, lastSeenVersion } = input
  if (!isValidAppVersion(currentVersion)) {
    return { action: 'none' }
  }
  // A fresh install, or a profile from before this feature, starts counting from here.
  if (!lastSeenVersion || !isValidAppVersion(lastSeenVersion)) {
    return { action: 'record' }
  }
  const order = compareAppVersions(currentVersion, lastSeenVersion)
  if (order === 0) {
    return { action: 'none' }
  }
  // A downgrade only moves the marker, so the next upgrade shows from here.
  if (order < 0 || input.showOnUpdate === false) {
    return { action: 'record' }
  }
  return { action: 'show', fromVersion: lastSeenVersion }
}

/** Released versions in (fromVersion, toVersion], newest first; prereleases only when they are the
 *  target. Without `fromVersion` (reopened from Settings) it is the newest release up to `toVersion`. */
export function selectReleaseNotesVersions(
  versions: readonly string[],
  fromVersion: string | null,
  toVersion: string
): string[] {
  const inRange = versions
    .filter((version) => isValidAppVersion(version))
    .filter((version) => compareAppVersions(version, toVersion) <= 0)
    .filter((version) => fromVersion === null || compareAppVersions(version, fromVersion) > 0)
    .filter(
      (version) => !isPrereleaseAppVersion(version) || compareAppVersions(version, toVersion) === 0
    )
    .sort((a, b) => compareAppVersions(b, a))
  return fromVersion === null ? inRange.slice(0, 1) : inRange
}
