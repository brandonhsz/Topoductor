import type { FolderWorkspace } from '../folder-workspaces/folder-workspace-types'
import type { ProjectGroup } from '../project/groups/project-group-types'
import type { Repo } from '../repository/repo-types'
import type { ProjectOrderBy } from '../ui-chrome/ui-chrome-types'
import type { WorktreeLineage } from '../worktree/lineage-types'
import type { WorkspaceStatusDefinition, Worktree } from '../worktree/types'
import type { ExecutionHostId } from '../execution-host/execution-host'
import type { HiddenProjects } from '../project/catalog/hidden-projects'
import type { WorkspaceSortBy } from '../workspace-view/workspace-row-sort'
import type { SidebarLineageParentIdentities } from './lineage/worktree-lineage-projection'
import type { ProjectSectionModel } from './sections/project-section-grouping'
import type { DelegatedChildPredicate } from './sections/row-builders'
import type {
  ImportedWorktreesCardCandidate,
  NewExternalWorktreesInboxCandidate,
  PendingCreationRef,
  PinnedWorktreeDisplayPolicy,
  RepoOfWorktree,
  SidebarPRGroupReader,
  WorktreeGroupBy
} from './row-types'

/** Everything the row builder reads. Pure data: no store, clock or client-specific state. */
export type SidebarRowPlanInputs = {
  groupBy: WorktreeGroupBy
  sortBy: WorkspaceSortBy
  /** Visible worktrees in the frozen sort order. */
  worktrees: Worktree[]
  /** Host identities of the Done lane's rows, when it is ordered apart from `worktrees`. */
  doneLaneOrder?: readonly string[]
  repoMap: Map<string, Repo>
  /** Every host's registration of every project (repo.list); repoMap keeps one per id. */
  repos: readonly Repo[]
  /** Defaults to repoMap's registration for the row's repo id. */
  repoOfWorktree?: RepoOfWorktree
  prGroupOf: SidebarPRGroupReader
  repoOrder?: Map<string, number>
  workspaceStatuses: readonly WorkspaceStatusDefinition[]
  projectOrderBy: ProjectOrderBy
  lineageById: Record<string, WorktreeLineage>
  /** Parents resolved once over every visible store's complete rows; nesting reuses them. */
  lineageParentIdentities?: SidebarLineageParentIdentities
  /** Children orchestration delegated; parents count them apart. */
  isDelegatedChild?: DelegatedChildPredicate
  worktreeMap: Map<string, Worktree>
  nestLineage: boolean
  projectGroups: readonly ProjectGroup[]
  placeholderRepos: ReadonlyMap<string, Repo>
  importedWorktreesByRepo: ReadonlyMap<string, ImportedWorktreesCardCandidate>
  newExternalWorktreesInboxByRepo: ReadonlyMap<string, NewExternalWorktreesInboxCandidate>
  pendingCreations: readonly PendingCreationRef[]
  projectGrouping?: ProjectSectionModel
  folderWorkspaces: readonly FolderWorkspace[]
  hostLabelById?: ReadonlyMap<string, string>
  defaultHostId: ExecutionHostId
  pinnedDisplayPolicy: PinnedWorktreeDisplayPolicy
  filterRepoIds: readonly string[]
  /** A hidden project's rows reach the plan only under a folder workspace; they never make its section. */
  hiddenProjects?: HiddenProjects
  /** Filtered-out workspaces whose activity still ranks their project under Recent order. */
  activityOnlyWorktrees?: readonly Worktree[]
  /** The rows go under host sections, where every host lists its own groups. */
  hostScoped?: boolean
}
