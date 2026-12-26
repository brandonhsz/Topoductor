import { getForkedChildEntryPath } from '../../worker-threads/forked-child-entry-path'

// topod resolves this literal beside topod.js; build-topod.mjs emits it from TOPOD_CHILD_ENTRY_POINTS.
export const AI_VAULT_SERVICE_ENTRY_FILENAME = 'session-scanner-service-entry.js'

export function getAiVaultServiceEntryPath(): string {
  return getForkedChildEntryPath(AI_VAULT_SERVICE_ENTRY_FILENAME)
}
