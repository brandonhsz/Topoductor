import { useEffect, useMemo, useState } from 'react'
import type { GitHubCloneableRepository } from '../../../src/shared/github/repositories/github-cloneable-repository'
import {
  filterRepositoriesByName,
  GITHUB_REPOSITORY_SEARCH_DEBOUNCE_MS,
  GITHUB_REPOSITORY_SEARCH_MIN_LENGTH,
  mergeRepositoryResults
} from '../../../src/shared/github/repositories/github-cloneable-repository-search'
import type { RpcClient } from '../transport/rpc/rpc-client-contract'
import { listHostGitHubRepos } from './github-repo-list-operations'

export type GitHubRepoSuggestions = {
  status: 'loading' | 'ready' | 'unavailable'
  repositories: GitHubCloneableRepository[]
  searching: boolean
}

/** The computer's own repos filtered by `filter`, plus GitHub search hits once the filter is long enough. */
export function useGitHubRepoSuggestions(client: RpcClient, filter: string): GitHubRepoSuggestions {
  const [status, setStatus] = useState<GitHubRepoSuggestions['status']>('loading')
  const [own, setOwn] = useState<GitHubCloneableRepository[]>([])
  const [searched, setSearched] = useState<{
    query: string
    repositories: GitHubCloneableRepository[]
  } | null>(null)
  const query = filter.trim()
  const shouldSearch = query.length >= GITHUB_REPOSITORY_SEARCH_MIN_LENGTH

  useEffect(() => {
    let live = true
    setStatus('loading')
    listHostGitHubRepos(client, '')
      .then((repositories) => {
        if (!live) {
          return
        }
        setOwn(repositories ?? [])
        setStatus(repositories ? 'ready' : 'unavailable')
      })
      .catch(() => {
        if (live) {
          setStatus('unavailable')
        }
      })
    return () => {
      live = false
    }
  }, [client])

  useEffect(() => {
    if (!shouldSearch || status !== 'ready') {
      return
    }
    let live = true
    const timer = setTimeout(() => {
      listHostGitHubRepos(client, query)
        .then((repositories) => {
          if (live) {
            setSearched({ query, repositories: repositories ?? [] })
          }
        })
        .catch(() => {
          if (live) {
            setSearched({ query, repositories: [] })
          }
        })
    }, GITHUB_REPOSITORY_SEARCH_DEBOUNCE_MS)
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [client, query, shouldSearch, status])

  const repositories = useMemo(() => {
    const ownMatches = filterRepositoriesByName(own, query)
    if (!shouldSearch || searched?.query !== query) {
      return ownMatches
    }
    return mergeRepositoryResults(ownMatches, searched.repositories)
  }, [own, query, searched, shouldSearch])

  return {
    status,
    repositories,
    searching: shouldSearch && status === 'ready' && searched?.query !== query
  }
}
