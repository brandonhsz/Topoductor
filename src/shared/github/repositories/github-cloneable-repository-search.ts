import type { GitHubCloneableRepository } from './github-cloneable-repository'

/** Shorter filters only narrow the viewer's own list; GitHub search starts here. */
export const GITHUB_REPOSITORY_SEARCH_MIN_LENGTH = 3
export const GITHUB_REPOSITORY_SEARCH_DEBOUNCE_MS = 400

export function filterRepositoriesByName(
  repositories: readonly GitHubCloneableRepository[],
  filter: string
): GitHubCloneableRepository[] {
  const needle = filter.trim().toLowerCase()
  if (!needle) {
    return [...repositories]
  }
  return repositories.filter((repo) => repo.fullName.toLowerCase().includes(needle))
}

/** The viewer's own repos first, then GitHub search hits they don't already have. */
export function mergeRepositoryResults(
  own: readonly GitHubCloneableRepository[],
  searched: readonly GitHubCloneableRepository[]
): GitHubCloneableRepository[] {
  const seen = new Set(own.map((repo) => repo.fullName.toLowerCase()))
  return [...own, ...searched.filter((repo) => !seen.has(repo.fullName.toLowerCase()))]
}
