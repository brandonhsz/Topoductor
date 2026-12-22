import { readGitHubCacheDatabase } from '../github-cache/github-cache-database'

/** The saved GitHub cache, or null when it can't be read. */
export function readStoredGitHubCache(
  dataFile: string
): ReturnType<typeof readGitHubCacheDatabase> | null {
  try {
    return readGitHubCacheDatabase(dataFile)
  } catch (error) {
    // A disposable cache must never block startup; the first poll refills it.
    console.warn('[persistence] Failed to read github cache:', error)
    return null
  }
}
