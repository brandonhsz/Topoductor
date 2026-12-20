import type {
  CheckStatus,
  ProviderCheckSummary
} from '../../../../../shared/github/pull-requests/pull-request-types'
import type { HostedReviewState } from '../../../../../shared/source-control/hosted-review/hosted-review-contracts'
import type {
  GitFileStatus,
  GitStatusEntry,
  GitUpstreamStatus
} from '../../../../../shared/git/status/git-status-types'

export type SummaryChecks =
  | { kind: 'counts'; passed: number; pending: number; failed: number }
  | { kind: 'outcome'; outcome: 'success' | 'failure' | 'pending' }
  | { kind: 'none' }

export type SummaryReview = {
  label: 'PR' | 'MR'
  number: number
  title: string
  state: HostedReviewState | null
  checks: SummaryChecks
  /** Comments already read for this review; null when no read exists, so nothing is claimed. */
  commentCount: number | null
}

export type SummaryReviewSection =
  | { kind: 'review'; review: SummaryReview }
  | { kind: 'loading' }
  | { kind: 'none' }
  | { kind: 'unsupported' }
  | { kind: 'detached' }

export type SummaryBranch = {
  /** Branch name, or the short HEAD for a detached checkout. */
  name: string
  detached: boolean
  upstream: { ahead: number; behind: number } | 'unpublished' | null
  base: string | null
}

export type SummaryFile = {
  path: string
  dir: string
  name: string
  status: GitFileStatus
  added: number | null
  removed: number | null
  conflicted: boolean
  /** The row that opens: the working-tree side wins so the editor shows what is on disk. */
  entry: GitStatusEntry
}

export type SummaryChanges =
  | { kind: 'files'; files: SummaryFile[]; total: number }
  | { kind: 'clean' }
  | { kind: 'huge'; limit: number }
  | { kind: 'error'; message: string }
  | { kind: 'unread' }

/** Counts when the provider reports per-check totals; a GitLab pipeline only has its own verdict. */
export function summarizeReviewChecks(
  summary: ProviderCheckSummary | undefined,
  status: CheckStatus | undefined
): SummaryChecks {
  if (summary && summary.scope !== 'pipeline' && summary.total > 0) {
    return {
      kind: 'counts',
      passed: summary.passed,
      pending: summary.pending,
      failed: summary.failed
    }
  }
  const outcome = summary?.state ?? status
  if (outcome === 'success' || outcome === 'failure' || outcome === 'pending') {
    return { kind: 'outcome', outcome }
  }
  return { kind: 'none' }
}

export function splitSummaryPath(path: string): { dir: string; name: string } {
  const slash = path.lastIndexOf('/')
  return slash === -1
    ? { dir: '', name: path }
    : { dir: path.slice(0, slash + 1), name: path.slice(slash + 1) }
}

function addCount(left: number | null, right: number | undefined): number | null {
  if (typeof right !== 'number') {
    return left
  }
  return (left ?? 0) + right
}

/** One row per path: staged and unstaged sides of a file read as one change here. */
export function buildSummaryFiles(entries: readonly GitStatusEntry[]): SummaryFile[] {
  const byPath = new Map<string, SummaryFile>()
  for (const entry of entries) {
    const existing = byPath.get(entry.path)
    const conflicted = Boolean(entry.conflictStatus)
    if (!existing) {
      byPath.set(entry.path, {
        path: entry.path,
        ...splitSummaryPath(entry.path),
        status: entry.status,
        added: typeof entry.added === 'number' ? entry.added : null,
        removed: typeof entry.removed === 'number' ? entry.removed : null,
        conflicted,
        entry
      })
      continue
    }
    const preferThis = entry.area !== 'staged' || conflicted
    byPath.set(entry.path, {
      ...existing,
      status: preferThis ? entry.status : existing.status,
      added: addCount(existing.added, entry.added),
      removed: addCount(existing.removed, entry.removed),
      conflicted: existing.conflicted || conflicted,
      entry: preferThis ? entry : existing.entry
    })
  }
  // Conflicts lead because they block every other step.
  return [...byPath.values()].sort((a, b) => Number(b.conflicted) - Number(a.conflicted))
}

export function buildSummaryChanges(args: {
  entries: readonly GitStatusEntry[] | undefined
  huge: { limit: number } | undefined
  readError: string | undefined
}): SummaryChanges {
  if (args.huge) {
    return { kind: 'huge', limit: args.huge.limit }
  }
  if (!args.entries) {
    return args.readError ? { kind: 'error', message: args.readError } : { kind: 'unread' }
  }
  const files = buildSummaryFiles(args.entries)
  return files.length === 0 ? { kind: 'clean' } : { kind: 'files', files, total: files.length }
}

export function summarizeUpstream(
  status: GitUpstreamStatus | undefined
): SummaryBranch['upstream'] {
  if (!status) {
    return null
  }
  if (!status.hasUpstream) {
    return status.hasConfiguredPushTarget ? null : 'unpublished'
  }
  return { ahead: status.ahead, behind: status.behind }
}
