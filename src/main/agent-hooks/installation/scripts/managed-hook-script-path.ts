import { join } from 'node:path'
import { topoUserDir } from '../../../credentials/topo-user-directory'

export const MANAGED_HOOK_SCRIPTS_DIR_NAME = 'agent-hooks'

// Parallel Topo instances must share one user-wide script path.
export function getSharedManagedScriptPath(scriptFileName: string): string {
  return join(topoUserDir(), MANAGED_HOOK_SCRIPTS_DIR_NAME, scriptFileName)
}
