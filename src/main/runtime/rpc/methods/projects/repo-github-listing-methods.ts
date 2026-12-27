import { defineMethod, notShared } from '../../core'
import { REPO_CLONE_CANCEL_METHODS } from './repo-clone-cancel-methods'
import { RepoListGitHubRepos } from '../../../../../shared/rpc-contract/projects/repo-params'
import { listCloneableRepositories } from '../../../../github/client/list/cloneable-repositories'

// Runs this host's gh, so a phone or web client can pick a repo to clone without its own GitHub sign-in.
export const REPO_GITHUB_LISTING_METHODS = [
  defineMethod({
    name: 'repo.listGitHubRepos',
    ...notShared('workspace'),
    callers: { phone: 'execution-host', teammate: 'refused' },
    params: RepoListGitHubRepos,
    handler: (params) => listCloneableRepositories(params)
  })
] as const

/** repo.ts spreads both through one line to stay under its line cap. */
export const REPO_CLONE_AND_GITHUB_LISTING_METHODS = [
  ...REPO_CLONE_CANCEL_METHODS,
  ...REPO_GITHUB_LISTING_METHODS
] as const
