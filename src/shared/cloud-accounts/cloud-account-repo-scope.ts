import { getRepoExecutionHostId, LOCAL_EXECUTION_HOST_ID } from '../execution-host/execution-host'

/** Tokens sit in this computer's keychain, so only checkouts on this computer get a profile. */
export function isCloudAccountRepo(repo: {
  connectionId?: string | null
  executionHostId?: string | null
}): boolean {
  return getRepoExecutionHostId(repo) === LOCAL_EXECUTION_HOST_ID
}
