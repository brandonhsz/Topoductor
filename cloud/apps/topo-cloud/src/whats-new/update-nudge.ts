// GET /whats-new/nudge.json: the update campaign installed Topos poll (src/main/updater/nudges). Its id
// follows the latest GitHub release, so publishing a release is what nudges open apps to check for it.

/** Server-side rollout flags (src/main/updater/rollout/rollout-flags.ts); started as Orca's last values. */
const ROLLOUT = {
  version: 1,
  flags: {
    'legacy-journal-delete': { state: 'on', percent: 50 },
    'mac-menu-bar-helper': { state: 'on', percent: 100, minVersion: '1.4.284' }
  }
} as const

const CACHE_MS = 60_000
// The CDN keeps it a minute; apps poll every 15 minutes.
export const NUDGE_CACHE_CONTROL = 'public, max-age=60, s-maxage=60, stale-while-revalidate=600'

type Nudge = { id?: string; maxVersion?: string; rollout: typeof ROLLOUT }

let cached: { at: number; version: string | null } | null = null

function releaseRepo(env: NodeJS.ProcessEnv): string {
  return env.TOPO_RELEASE_REPO?.trim() || 'brandonhsz/Topoductor'
}

/** The version the mac updater feed of the latest release names, as installed Topos read it. */
async function latestReleaseVersion(fetchImpl: typeof fetch, env: NodeJS.ProcessEnv) {
  const url = `https://github.com/${releaseRepo(env)}/releases/latest/download/latest-mac.yml`
  const response = await fetchImpl(url, { signal: AbortSignal.timeout(5_000), cache: 'no-store' })
  if (!response.ok) {
    return null
  }
  const match = /^version:\s*['"]?(\d+\.\d+\.\d+)['"]?\s*$/m.exec(await response.text())
  return match?.[1] ?? null
}

/** Installs up to the release before `version` are nudged; one without a previous patch nudges none. */
export function nudgeForRelease(version: string | null): Nudge {
  const [major, minor, patch] = (version ?? '').split('.').map(Number)
  if (version === null || !patch || major === undefined || minor === undefined) {
    return { rollout: ROLLOUT }
  }
  return { id: `release-${version}`, maxVersion: `${major}.${minor}.${patch - 1}`, rollout: ROLLOUT }
}

export async function currentUpdateNudge(
  now = Date.now(),
  fetchImpl: typeof fetch = fetch,
  env: NodeJS.ProcessEnv = process.env
): Promise<Nudge> {
  if (!cached || now - cached.at >= CACHE_MS) {
    // A failed read keeps the last version, so a GitHub hiccup doesn't drop the campaign.
    const version = await latestReleaseVersion(fetchImpl, env).catch(() => null)
    cached = { at: now, version: version ?? cached?.version ?? null }
  }
  return nudgeForRelease(cached.version)
}

export function resetUpdateNudgeCache(): void {
  cached = null
}
