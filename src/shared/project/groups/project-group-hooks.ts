import type {
  TopoHooks,
  RepoHookSettings,
  SetupRunPolicy
} from '../../workspace-setup/topo-yaml-hook-types'
import type { SetupConfig } from '../../workspace-setup/hooks/topo-hook-setup-config'
export type GroupHookCheckResult = {
  status?: 'ok' | 'error'
  hasHooks: boolean
  hooks: TopoHooks | null
  mayNeedUpdate: boolean
  unreadable?: true
  unavailable?: 'wsl-distro-stopped' | 'wsl-distro-unverifiable'
  hookSettings?: RepoHookSettings
  setupRunPolicy: SetupRunPolicy
  setupConfig: SetupConfig | null
}
