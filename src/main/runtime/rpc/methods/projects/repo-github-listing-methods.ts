import { defineMethod, notShared } from '../../core'
import { RepoListGitHubRepos } from '../../../../../shared/rpc-contract/projects/repo-params'
import { listCloneableRepositories } from '../../../../github/client/list/cloneable-repositories'

// Runs this host's gh, so a phone or web client can pick a repo to clone without its own GitHub sign-in.
export const REPO_GITHUB_LISTING_METHODS = [
  defineMethod({
    name: 'repo.listGitHubRepos',
    ...notShared('workspace'),
    params: RepoListGitHubRepos,
    handler: (params) => listCloneableRepositories(params)
  })
] as const
