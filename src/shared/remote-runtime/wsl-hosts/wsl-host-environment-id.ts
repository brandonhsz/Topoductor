export const WSL_HOST_ENVIRONMENT_ID_PREFIX = 'wsl:'

/** Synchronous, for callers that only hold an environment id. */
export function isWslTopodEnvironmentId(environmentId: string): boolean {
  return environmentId.startsWith(WSL_HOST_ENVIRONMENT_ID_PREFIX)
}
