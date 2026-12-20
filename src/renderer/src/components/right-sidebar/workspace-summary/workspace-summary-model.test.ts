import { describe, expect, it } from 'vitest'
import type { GitStatusEntry } from '../../../../../shared/git/status/git-status-types'
import {
  buildSummaryChanges,
  buildSummaryFiles,
  splitSummaryPath,
  summarizeReviewChecks,
  summarizeUpstream
} from './workspace-summary-model'

const entry = (
  overrides: Partial<GitStatusEntry> & Pick<GitStatusEntry, 'path'>
): GitStatusEntry => ({
  status: 'modified',
  area: 'unstaged',
  ...overrides
})

describe('summarizeReviewChecks', () => {
  it('reports per-check counts when the provider has them', () => {
    expect(
      summarizeReviewChecks(
        { state: 'pending', total: 5, passed: 3, failed: 1, pending: 1, neutral: 0 },
        'pending'
      )
    ).toEqual({ kind: 'counts', passed: 3, pending: 1, failed: 1 })
  })

  it('uses the verdict alone for a GitLab pipeline', () => {
    expect(
      summarizeReviewChecks(
        {
          state: 'failure',
          total: 1,
          passed: 0,
          failed: 1,
          pending: 0,
          neutral: 0,
          scope: 'pipeline'
        },
        'failure'
      )
    ).toEqual({ kind: 'outcome', outcome: 'failure' })
  })

  it('falls back to the coarse status, and claims nothing for neutral', () => {
    expect(summarizeReviewChecks(undefined, 'success')).toEqual({
      kind: 'outcome',
      outcome: 'success'
    })
    expect(summarizeReviewChecks(undefined, 'neutral')).toEqual({ kind: 'none' })
    expect(
      summarizeReviewChecks(
        { state: 'none', total: 0, passed: 0, failed: 0, pending: 0, neutral: 0 },
        'neutral'
      )
    ).toEqual({ kind: 'none' })
  })
})

describe('splitSummaryPath', () => {
  it('keeps the trailing slash on the directory', () => {
    expect(splitSummaryPath('src/auth/refresh.ts')).toEqual({
      dir: 'src/auth/',
      name: 'refresh.ts'
    })
    expect(splitSummaryPath('README.md')).toEqual({ dir: '', name: 'README.md' })
  })
})

describe('buildSummaryFiles', () => {
  it('merges staged and unstaged sides of one path and opens the working-tree side', () => {
    const staged = entry({ path: 'a.ts', area: 'staged', status: 'added', added: 10, removed: 0 })
    const unstaged = entry({ path: 'a.ts', area: 'unstaged', added: 2, removed: 1 })
    const [file] = buildSummaryFiles([staged, unstaged])
    expect(file).toMatchObject({ path: 'a.ts', status: 'modified', added: 12, removed: 1 })
    expect(file.entry).toBe(unstaged)
  })

  it('leaves counts unknown when no side reports them', () => {
    const [file] = buildSummaryFiles([entry({ path: 'image.png', status: 'added' })])
    expect(file.added).toBeNull()
    expect(file.removed).toBeNull()
  })

  it('lists conflicts first', () => {
    const files = buildSummaryFiles([
      entry({ path: 'a.ts' }),
      entry({ path: 'b.ts', conflictKind: 'both_modified', conflictStatus: 'unresolved' })
    ])
    expect(files.map((file) => file.path)).toEqual(['b.ts', 'a.ts'])
    expect(files[0].conflicted).toBe(true)
  })
})

describe('buildSummaryChanges', () => {
  it('distinguishes unread, failed, huge and clean status', () => {
    expect(
      buildSummaryChanges({ entries: undefined, huge: undefined, readError: undefined })
    ).toEqual({ kind: 'unread' })
    expect(buildSummaryChanges({ entries: undefined, huge: undefined, readError: 'boom' })).toEqual(
      {
        kind: 'error',
        message: 'boom'
      }
    )
    expect(
      buildSummaryChanges({ entries: [], huge: { limit: 5000 }, readError: undefined })
    ).toEqual({ kind: 'huge', limit: 5000 })
    expect(buildSummaryChanges({ entries: [], huge: undefined, readError: undefined })).toEqual({
      kind: 'clean'
    })
  })

  it('counts distinct paths', () => {
    const changes = buildSummaryChanges({
      entries: [
        entry({ path: 'a.ts', area: 'staged' }),
        entry({ path: 'a.ts' }),
        entry({ path: 'b.ts', status: 'untracked', area: 'untracked' })
      ],
      huge: undefined,
      readError: undefined
    })
    expect(changes.kind === 'files' && changes.total).toBe(2)
  })
})

describe('summarizeUpstream', () => {
  it('reports counts only when an upstream exists', () => {
    expect(summarizeUpstream(undefined)).toBeNull()
    expect(summarizeUpstream({ hasUpstream: true, ahead: 2, behind: 0 })).toEqual({
      ahead: 2,
      behind: 0
    })
    expect(summarizeUpstream({ hasUpstream: false, ahead: 0, behind: 0 })).toBe('unpublished')
    expect(
      summarizeUpstream({
        hasUpstream: false,
        ahead: 0,
        behind: 0,
        hasConfiguredPushTarget: true
      })
    ).toBeNull()
  })
})
