import {
  getRuntimePathBasename,
  normalizeRuntimePathForComparison,
  relativePathInsideRoot,
  resolveRuntimePath
} from '../../file-access/cross-platform-path'
import { parseWslUncPath } from '../../file-access/wsl-paths'
import {
  isRuntimePathAbsoluteForRepo,
  resolveConfiguredWorktreeBasePaths,
  resolveWorkspaceLayoutPath
} from '../paths/configured-worktree-base-path'
import {
  isAgentScratchWorktreePath,
  type AgentScratchWorktreePathMatcher
} from './agent-scratch-worktrees'
import {
  createWorktreeVisibilitySourceMatcher,
  resolveCustomWorktreeVisibilitySources,
  type WorktreeVisibilitySourceMatcher
} from './visibility-sources'
import { isLegacyRepoForExternalWorktreeVisibility } from './external-worktree-visibility'
import { shouldShowWorktree } from './worktree-visibility-resolution'
import { isLineageAdoptedWorktreeMeta } from '../lineage/lineage-adoption'
import type { GlobalSettings } from '../../settings/global-settings-types'
import type { TopoWorkspaceLayout } from '../paths/topo-workspace-layout'
import type { Repo } from '../../repository/repo-types'
import type { WorktreeMeta } from '../meta-types'
import type { DetectedWorktree, Worktree, WorktreeOwnership } from '../types'

export function buildKnownTopoWorkspaceLayouts(
  settings: Pick<GlobalSettings, 'workspaceDir' | 'nestWorkspaces' | 'workspaceDirHistory'>,
  repo?: Pick<Repo, 'path' | 'connectionId' | 'worktreeBasePath'>
): TopoWorkspaceLayout[] {
  const layouts: TopoWorkspaceLayout[] = []
  for (const basePath of resolveConfiguredWorktreeBasePaths(repo)) {
    layouts.push({ path: basePath, nestWorkspaces: settings.nestWorkspaces })
  }
  if (settings.workspaceDir && shouldIncludeWorkspaceLayout(repo, settings.workspaceDir)) {
    layouts.push({
      path: repo
        ? resolveWorkspaceLayoutPath(repo.path, settings.workspaceDir)
        : settings.workspaceDir,
      nestWorkspaces: settings.nestWorkspaces
    })
    appendWorkspaceLayouts(
      layouts,
      (settings.workspaceDirHistory ?? [])
        .filter((layout) => shouldIncludeWorkspaceLayout(repo, layout.path))
        .map((layout) => ({
          ...layout,
          path: repo ? resolveWorkspaceLayoutPath(repo.path, layout.path) : layout.path
        }))
    )
  }

  const wslLayouts = repo ? buildWslWorkspaceLayouts(repo.path, settings) : []
  appendWorkspaceLayouts(layouts, wslLayouts)

  const seen = new Set<string>()
  return layouts.filter((layout) => {
    const key = `${normalizeRuntimePathForComparison(layout.path)}:${layout.nestWorkspaces}`
    if (seen.has(key)) {
      return false
    }
    seen.add(key)
    return Boolean(layout.path)
  })
}

function appendWorkspaceLayouts(
  target: TopoWorkspaceLayout[],
  source: readonly TopoWorkspaceLayout[]
): void {
  // Persisted workspace history can exceed the argument limit of push(...source).
  for (const layout of source) {
    target.push(layout)
  }
}

function shouldIncludeWorkspaceLayout(
  repo: Pick<Repo, 'path' | 'connectionId'> | undefined,
  layoutPath: string
): boolean {
  return !repo?.connectionId || !isRuntimePathAbsoluteForRepo(repo.path, layoutPath)
}

function buildWslWorkspaceLayouts(
  repoPath: string,
  settings: Pick<GlobalSettings, 'nestWorkspaces' | 'workspaceDirHistory'>
): TopoWorkspaceLayout[] {
  const parsed = parseWslUncPath(repoPath)
  if (!parsed) {
    return []
  }
  const homeMatch = parsed.linuxPath.match(/^\/home\/[^/]+(?:\/|$)/)
  const linuxHome = homeMatch?.[0].replace(/\/$/, '')
  if (!linuxHome) {
    return []
  }
  const root = `//wsl.localhost/${parsed.distro}${linuxHome}/topo/workspaces`
  const historicalModes = (settings.workspaceDirHistory ?? []).map(
    (layout) => layout.nestWorkspaces
  )
  const modes = [settings.nestWorkspaces, ...historicalModes]
  return [...new Set(modes)].map((nestWorkspaces) => ({ path: root, nestWorkspaces }))
}

export function classifyWorktreeOwnership(args: {
  repo: Pick<Repo, 'path' | 'worktreeBasePath'>
  worktree: Pick<Worktree, 'path' | 'isMainWorktree'>
  meta?: WorktreeMeta
  hasStrongTopoMeta?: boolean
  settings: Pick<GlobalSettings, 'workspaceDir' | 'nestWorkspaces' | 'workspaceDirHistory'>
  knownTopoLayouts: TopoWorkspaceLayout[]
  agentScratchWorktreePathMatcher?: AgentScratchWorktreePathMatcher
  worktreeVisibilitySourceMatcher?: WorktreeVisibilitySourceMatcher
  visibilitySource?: ReturnType<WorktreeVisibilitySourceMatcher>
}): WorktreeOwnership {
  if (args.hasStrongTopoMeta ?? hasStrongTopoMetadata(args.meta)) {
    return 'topo-managed'
  }

  const visibilitySource =
    args.visibilitySource !== undefined
      ? args.visibilitySource
      : args.worktreeVisibilitySourceMatcher?.(args.worktree.path)
  if (visibilitySource?.kind === 'built-in') {
    return 'agent-scratch'
  }
  const configuredBasePaths = resolveConfiguredWorktreeBasePaths(args.repo)
  // Classify tool scratch before layout heuristics; explicitly configured project bases remain exempt (#9388, #15232).
  if (
    args.agentScratchWorktreePathMatcher?.(args.worktree.path) ??
    isAgentScratchWorktreePath(args.repo.path, args.worktree.path, configuredBasePaths)
  ) {
    return 'agent-scratch'
  }

  for (let i = 0; i < configuredBasePaths.length; i += 1) {
    if (relativePathInsideRoot(configuredBasePaths[i], args.worktree.path) !== null) {
      // Why: an explicit project base is trusted even when global workspace nesting is flat.
      return 'external'
    }
  }

  if (isUnderFlatOrUntrustedTopoRoot(args.worktree.path, args.knownTopoLayouts)) {
    return 'unknown-legacy'
  }

  if (isUnderBlankWorkspaceDirRoot(args)) {
    return 'unknown-legacy'
  }

  if (canClassifyAsExternal(args.worktree.path, args.knownTopoLayouts)) {
    // A Topo-shaped path alone cannot prove creation; users can git worktree add there.
    return 'external'
  }

  return 'unknown-legacy'
}

export function toDetectedWorktree(args: {
  repo: Repo
  worktree: Worktree
  meta?: WorktreeMeta
  settings: Pick<
    GlobalSettings,
    'workspaceDir' | 'nestWorkspaces' | 'workspaceDirHistory' | 'worktreeVisibilityDefaults'
  >
  knownTopoLayouts: TopoWorkspaceLayout[]
  isLegacyRepoForVisibility?: boolean
  agentScratchWorktreePathMatcher?: AgentScratchWorktreePathMatcher
  worktreeVisibilitySourceMatcher?: WorktreeVisibilitySourceMatcher
  selectedCheckoutCanonicalPath?: string
}): DetectedWorktree {
  const sourceMatcher =
    args.worktreeVisibilitySourceMatcher ??
    createWorktreeVisibilitySourceMatcher(
      [args.repo.path],
      resolveCustomWorktreeVisibilitySources(args.repo, args.settings.worktreeVisibilityDefaults),
      resolveConfiguredWorktreeBasePaths(args.repo)
    )
  const visibilitySource = sourceMatcher(args.worktree.path)
  const ownership = classifyWorktreeOwnership({
    repo: args.repo,
    worktree: args.worktree,
    meta: args.meta,
    settings: args.settings,
    knownTopoLayouts: args.knownTopoLayouts,
    agentScratchWorktreePathMatcher: args.agentScratchWorktreePathMatcher,
    visibilitySource
  })
  const selectedCheckout = isSelectedCheckoutPath(
    args.worktree.path,
    args.repo.path,
    args.selectedCheckoutCanonicalPath
  )
  const isLegacyRepoForVisibility =
    args.isLegacyRepoForVisibility ?? isLegacyRepoForExternalWorktreeVisibility(args.repo)
  const visible = shouldShowWorktree({
    worktree: args.worktree,
    ownership,
    repo: args.repo,
    isLegacyRepoForVisibility,
    isSelectedCheckout: selectedCheckout,
    importedExternalWorktreePaths: args.repo.importedExternalWorktreePaths,
    visibilityDefaults: args.settings.worktreeVisibilityDefaults,
    visibilitySource,
    isLineageAdopted: isLineageAdoptedWorktreeMeta(args.meta)
  })

  return {
    ...args.worktree,
    ownership,
    selectedCheckout,
    visible,
    ...(visibilitySource ? { visibilitySource } : {})
  }
}

export function applyMetadataFallbackVisibility(detected: DetectedWorktree): DetectedWorktree {
  if (detected.ownership === 'agent-scratch' || detected.visibilitySource) {
    // Why: retain scratch policy, including explicit imports, while ordinary fallback fails open.
    return detected
  }
  return {
    ...detected,
    visible: true,
    ownership: detected.ownership === 'topo-managed' ? 'topo-managed' : 'unknown-legacy'
  }
}

export function areRuntimePathsEqual(leftPath: string, rightPath: string): boolean {
  return (
    normalizeRuntimePathForComparison(leftPath) === normalizeRuntimePathForComparison(rightPath)
  )
}

export function isSelectedCheckoutPath(
  worktreePath: string,
  repoPath: string,
  selectedCheckoutCanonicalPath?: string
): boolean {
  return (
    areRuntimePathsEqual(worktreePath, repoPath) ||
    (selectedCheckoutCanonicalPath !== undefined &&
      areRuntimePathsEqual(worktreePath, selectedCheckoutCanonicalPath))
  )
}

export function hasStrongTopoMetadata(meta: WorktreeMeta | undefined): boolean {
  return Boolean(
    meta?.topoCreatedAt ||
    meta?.topoCreationWorkspaceLayout ||
    meta?.createdAt ||
    meta?.createdWithAgent ||
    meta?.pushTarget ||
    meta?.sparseBaseRef ||
    meta?.sparsePresetId ||
    meta?.preserveBranchOnDelete
  )
}

function isUnderFlatOrUntrustedTopoRoot(
  worktreePath: string,
  knownTopoLayouts: TopoWorkspaceLayout[]
): boolean {
  for (const layout of knownTopoLayouts) {
    const relative = relativePathInsideRoot(layout.path, worktreePath)
    if (relative === null) {
      continue
    }
    if (!layout.nestWorkspaces) {
      return true
    }
  }
  return false
}

/** A blank nested workspaceDir put worktrees in <repo>/<repoName>; hiding those as external reads as lost work (#23896). */
function isUnderBlankWorkspaceDirRoot(args: {
  repo: Pick<Repo, 'path'>
  worktree: Pick<Worktree, 'path'>
  settings: Pick<GlobalSettings, 'workspaceDirHistory'>
}): boolean {
  if (
    !args.settings.workspaceDirHistory?.some(
      (layout) => layout.path === '' && layout.nestWorkspaces
    )
  ) {
    return false
  }
  const repoName = getRuntimePathBasename(args.repo.path).replace(/\.git$/, '')
  return (
    relativePathInsideRoot(resolveRuntimePath(args.repo.path, repoName), args.worktree.path) !==
    null
  )
}

function canClassifyAsExternal(
  worktreePath: string,
  knownTopoLayouts: TopoWorkspaceLayout[]
): boolean {
  if (knownTopoLayouts.length === 0) {
    return false
  }
  for (const layout of knownTopoLayouts) {
    const relative = relativePathInsideRoot(layout.path, worktreePath)
    if (relative === null) {
      continue
    }
    return layout.nestWorkspaces
  }
  return true
}
