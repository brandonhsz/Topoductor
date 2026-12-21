import { useMemo } from 'react'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import { useActiveRepo } from '@/store/repos/use-repository-catalog'
import { useActiveWorktree } from '@/store/workspaces/selection/use-selected-worktree'
import { prCommentsCacheSuffix } from '@/store/github/cache/cache-identity'
import { useTranslate } from '@/i18n/use-translate'
import { getGitHubRepoCacheKey } from '../../../../../shared/github/cache/github-cache-key'
import { isGitRepoKind } from '../../../../../shared/repository/repo-kind'
import { physicalWorkspaceOf } from '../../../../../shared/workspace/identity/person-workspace-key'
import { getWorktreeGitIdentityDisplay } from '../../../../../shared/worktree/row-display/git-identity-display'
import {
  getWorktreeCardReviewCacheKeys,
  resolveWorktreeCardReview
} from '../../sidebar/workspace-card/review/worktree-card-review-resolution'
import { getReviewLabel } from '../../sidebar/workspace-card/review/worktree-review-presentation'
import { formatSourceControlRefLabel } from '../source-control/panel/branch-context-stats'
import {
  buildSummaryChanges,
  summarizeReviewChecks,
  summarizeUpstream,
  type SummaryBranch,
  type SummaryChanges,
  type SummaryReviewSection
} from './workspace-summary-model'

/** Folder workspaces hold several repos with their own Source Control; plain folders have no Git. */
export type WorkspaceSummaryKind = 'git' | 'folder-workspace' | 'plain-folder' | 'none'

export type WorkspaceSummaryData = {
  kind: WorkspaceSummaryKind
  worktreeId: string | null
  worktreePath: string | null
  review: SummaryReviewSection
  branch: SummaryBranch | null
  changes: SummaryChanges
}

const NO_REVIEW: SummaryReviewSection = { kind: 'none' }
const UNREAD: SummaryChanges = { kind: 'unread' }

export function useWorkspaceSummary(): WorkspaceSummaryData {
  const t = useTranslate()
  const worktree = useActiveWorktree()
  const repo = useActiveRepo()
  const isFolderWorkspace = useAppStoreKey('activeWorkspaceKey', (key) =>
    key ? physicalWorkspaceOf(key).startsWith('folder:') : false
  )
  const settings = useAppStoreKey('settings')
  const kind: WorkspaceSummaryKind = isFolderWorkspace
    ? 'folder-workspace'
    : !worktree
      ? 'none'
      : !repo || !isGitRepoKind(repo)
        ? 'plain-folder'
        : 'git'
  const worktreeId = worktree?.id ?? null
  const cacheKeys = useMemo(
    () =>
      worktree && kind === 'git'
        ? getWorktreeCardReviewCacheKeys(worktree, repo ?? undefined, settings)
        : null,
    [kind, repo, settings, worktree]
  )
  const hostedEntry = useAppStoreKey('hostedReviewCache', (cache) =>
    cacheKeys?.hostedReviewCacheKey ? cache[cacheKeys.hostedReviewCacheKey] : undefined
  )
  const prEntry = useAppStoreKey('prCache', (cache) =>
    cacheKeys?.prCacheKey ? cache?.[cacheKeys.prCacheKey] : undefined
  )
  const prDisplay = useMemo(
    () =>
      worktree && kind === 'git'
        ? resolveWorktreeCardReview(worktree, hostedEntry, prEntry, t).prDisplay
        : null,
    [hostedEntry, kind, prEntry, t, worktree]
  )
  // Only read comments the Checks panel already fetched; this panel starts no comment fetch.
  const commentsKey =
    repo && prDisplay?.provider === 'github'
      ? getGitHubRepoCacheKey(
          repo.path,
          repo.id,
          prCommentsCacheSuffix(
            prDisplay.number,
            prEntry?.data?.number === prDisplay.number ? prEntry.data.prRepo : undefined
          ),
          settings,
          repo.connectionId,
          repo.executionHostId,
          true
        )
      : ''
  const commentCount = useAppStoreKey('commentsCache', (cache) =>
    commentsKey ? (cache[commentsKey]?.data?.length ?? null) : null
  )
  const entries = useAppStoreKey('gitStatusByWorktree', (byId) =>
    worktreeId ? byId[worktreeId] : undefined
  )
  const huge = useAppStoreKey('gitStatusHugeByWorktree', (byId) =>
    worktreeId ? byId[worktreeId] : undefined
  )
  const readError = useAppStoreKey('gitStatusReadErrorByWorktree', (byId) =>
    worktreeId ? byId[worktreeId] : undefined
  )
  const upstreamStatus = useAppStoreKey('remoteStatusesByWorktree', (byId) =>
    worktreeId ? byId[worktreeId] : undefined
  )
  const compareBaseRef = useAppStoreKey('gitBranchCompareSummaryByWorktree', (byId) =>
    worktreeId ? byId[worktreeId]?.baseRef : undefined
  )

  const identity = worktree ? getWorktreeGitIdentityDisplay(worktree) : null
  const review = useMemo<SummaryReviewSection>(() => {
    if (kind !== 'git') {
      return NO_REVIEW
    }
    if (prDisplay) {
      if (prDisplay.provider === 'unsupported') {
        return { kind: 'unsupported' }
      }
      return {
        kind: 'review',
        review: {
          label: getReviewLabel(prDisplay),
          number: prDisplay.number,
          title: prDisplay.title,
          state: prDisplay.state ?? null,
          checks: summarizeReviewChecks(prDisplay.checksSummary, prDisplay.status),
          commentCount
        }
      }
    }
    if (identity?.kind === 'detached') {
      return { kind: 'detached' }
    }
    return hostedEntry === undefined && prEntry === undefined ? { kind: 'loading' } : NO_REVIEW
  }, [commentCount, hostedEntry, identity?.kind, kind, prDisplay, prEntry])

  const baseRef =
    compareBaseRef ??
    (prDisplay && prDisplay.provider !== 'unsupported' && 'baseRefName' in prDisplay
      ? prDisplay.baseRefName
      : undefined) ??
    worktree?.baseRef
  const branch: SummaryBranch | null =
    kind === 'git' && identity
      ? {
          name: identity.kind === 'branch' ? identity.branchName : identity.shortHead,
          detached: identity.kind === 'detached',
          upstream: identity.kind === 'branch' ? summarizeUpstream(upstreamStatus) : null,
          base: baseRef ? formatSourceControlRefLabel(baseRef) : null
        }
      : null
  const changes = useMemo(
    () => (kind === 'git' ? buildSummaryChanges({ entries, huge, readError }) : UNREAD),
    [entries, huge, kind, readError]
  )

  return {
    kind,
    worktreeId,
    worktreePath: worktree?.path ?? null,
    review,
    branch,
    changes
  }
}
