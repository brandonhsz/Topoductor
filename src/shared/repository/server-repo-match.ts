import type { Repo } from './repo-types'

export type RepoIdentity = Pick<Repo, 'id' | 'path' | 'displayName' | 'kind' | 'gitRemoteIdentity'>

function pathBasename(path: string): string {
  return (
    path
      .replace(/[\\/]+$/, '')
      .split(/[\\/]/)
      .pop()
      ?.toLowerCase() ?? ''
  )
}

/** Same remote first, then same project name, then same folder name; only a unique match counts. */
export function selectMatchingServerRepo(
  caller: RepoIdentity,
  serverRepos: readonly RepoIdentity[]
): { repo: RepoIdentity } | { candidates: RepoIdentity[] } {
  const remoteKey = caller.gitRemoteIdentity?.canonicalKey.trim().toLowerCase()
  const name = caller.displayName.trim().toLowerCase()
  const folder = pathBasename(caller.path)
  const rules: ((repo: RepoIdentity) => boolean)[] = [
    (repo) =>
      !!remoteKey && repo.gitRemoteIdentity?.canonicalKey.trim().toLowerCase() === remoteKey,
    (repo) => !!name && repo.displayName.trim().toLowerCase() === name,
    (repo) => !!folder && pathBasename(repo.path) === folder
  ]
  for (const rule of rules) {
    const matches = serverRepos.filter(rule)
    if (matches.length === 1) {
      return { repo: matches[0] }
    }
    if (matches.length > 1) {
      return { candidates: matches }
    }
  }
  return { candidates: [...serverRepos] }
}

function isRepoIdentity(value: unknown): value is RepoIdentity {
  return (
    typeof value === 'object' &&
    value !== null &&
    'id' in value &&
    typeof value.id === 'string' &&
    'path' in value &&
    typeof value.path === 'string' &&
    'displayName' in value &&
    typeof value.displayName === 'string'
  )
}

/** A server's `repo.list` reply, keeping only well-formed rows. */
export function readServerRepos(reply: unknown): RepoIdentity[] {
  if (typeof reply !== 'object' || reply === null || !('repos' in reply)) {
    return []
  }
  return Array.isArray(reply.repos) ? reply.repos.filter(isRepoIdentity) : []
}
