import type { ProjectSecretDeclaration } from '../project/project-config-types'

export type SetupRunPolicy = 'ask' | 'run-by-default' | 'skip-by-default'
export const SETUP_AGENT_STARTUP_POLICIES = ['start-immediately', 'wait-for-setup'] as const
export type SetupAgentStartupPolicy = (typeof SETUP_AGENT_STARTUP_POLICIES)[number]
export type HookCommandSourcePolicy = 'shared-only' | 'local-only' | 'run-both'

export type TopoProjectCommand = {
  name: string
  command: string
  description?: string
  port?: number
  icon?: string
}

export type TopoHooks = {
  scripts: {
    setup?: string // Runs after worktree is created
    initialize?: string // Runs on fresh checkout / cloud snapshot build
    refresh?: string // Runs when a cached checkout moves to a newer commit
    archive?: string // Runs before worktree is archived
  }
  setupAgentStartupPolicy?: SetupAgentStartupPolicy
  issueCommand?: string // Shared default command for linked GitHub issues
  defaultTabs?: TopoDefaultTabTemplate[] // Terminal tabs to create once for a new worktree
  commands?: TopoProjectCommand[] // Named on-demand project commands (test, lint, dev, etc.)
  secrets?: ProjectSecretDeclaration[] // Portable secret names only (never values or vault refs)
  environmentRecipes?: TopoVmRecipe[] // Project-scoped per-workspace environment recipes
  environmentRecipeDiagnostics?: TopoVmRecipeDiagnostic[] // Non-fatal validation issues from environmentRecipes
  worktree?: TopoWorktreeDefaults // Project-scoped defaults applied when a worktree is created
}

export type TopoWorktreeDefaults = {
  // Share large rebuildable directories such as node_modules across worktrees instead of copying installs.
  sharedDirectories?: string[]
  // Copy untracked files matching these relative paths/patterns (e.g. .env.local) into new worktrees.
  include?: string[]
}

export type TopoDefaultTabTemplate = {
  title?: string
  color?: string
  command?: string
}

export type EphemeralVmCheckoutMode = 'orca-worktree' | 'provisioned-root'

export type TopoVmRecipe = {
  id: string
  name: string
  create: string
  checkoutMode?: EphemeralVmCheckoutMode
  description?: string
  suspend?: string
  resume?: string
  destroy?: string
  destroyDisabled?: boolean
  // Per-mode wall-clock limits; topo.yaml accepts one number for every mode or a per-mode map.
  timeoutSeconds?: TopoVmRecipeTimeoutSeconds
  // Opt-in allowlist of Topo's environment variables the scripts receive (plus a safe base set).
  // Omitted means scripts inherit the full environment.
  passEnv?: string[]
}

export type TopoVmRecipeLifecycleMode = 'create' | 'suspend' | 'resume' | 'destroy'

export type TopoVmRecipeTimeoutSeconds = Partial<Record<TopoVmRecipeLifecycleMode, number>>

export type TopoVmRecipeDiagnostic = {
  index: number
  recipeId?: string
  field?: string
  message: string
}

export type RepoHookSettings = {
  // Retain the old hook-UI mode so persisted state reads without migration.
  mode: 'auto' | 'override'
  setupRunPolicy?: SetupRunPolicy
  setupAgentStartupPolicy?: SetupAgentStartupPolicy
  commandSourcePolicy?: HookCommandSourcePolicy
  scripts: {
    setup: string
    devcontainerCommands?: string[]
    archive: string
  }
}

/** A setup found in the repo's files, to save as its own; `archive` only when one was found. */
export type ImportedSetup = {
  setup: string
  archive?: string
  devcontainerCommands?: string[]
  hasSharedHooks: boolean
}

/** The hook settings to change; the host keeps every other one as saved. */
export type HookSettingsChange = Partial<
  Pick<RepoHookSettings, 'setupRunPolicy' | 'setupAgentStartupPolicy' | 'commandSourcePolicy'>
> & { setupScript?: string; archiveScript?: string; importedSetup?: ImportedSetup }

export type PersistedTrustedTopoHookEntry = {
  contentHash: string
  approvedAt: number
  /** Earlier approvals, newest first, so switching between branches' scripts doesn't re-prompt. */
  previousContentHashes?: string[]
}

export type PersistedTrustedTopoHookRepo = {
  all?: {
    approvedAt: number
  }
  setup?: PersistedTrustedTopoHookEntry
  initialize?: PersistedTrustedTopoHookEntry
  refresh?: PersistedTrustedTopoHookEntry
  commands?: PersistedTrustedTopoHookEntry
  archive?: PersistedTrustedTopoHookEntry
  issueCommand?: PersistedTrustedTopoHookEntry
  vmRecipe?: PersistedTrustedTopoHookEntry
}

export type PersistedTrustedTopoHooks = Record<string, PersistedTrustedTopoHookRepo>
