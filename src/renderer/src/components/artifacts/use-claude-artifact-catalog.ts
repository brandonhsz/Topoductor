import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type {
  ClaudeArtifactListPage,
  ClaudeArtifactRecord
} from '../../../../shared/artifacts/claude-artifacts'
import type { RuntimeClientTarget } from '../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import { useActiveWorkspaceOwnerTarget } from '@/runtime/rpc/targets/use-worktree-runtime-target'
import {
  claudeArtifactTargetKey,
  useClaudeArtifactChangesSubscription,
  useClaudeArtifactChangesTarget,
  useStableClaudeArtifactTarget
} from '../claude-artifact-panel/claude-artifact-changes'
import type { ClaudeArtifactCatalogEntry } from './claude-artifact-catalog'

const LOCAL: RuntimeClientTarget = { kind: 'local' }
const LIST_OPTIONS = { suppressFeatureInteraction: true, reuseRecentCompatibilityFailure: true }

type HostPage = {
  target: RuntimeClientTarget
  records: readonly ClaudeArtifactRecord[]
  nextCursor?: string
}

async function listPage(
  target: RuntimeClientTarget,
  cursor?: string
): Promise<ClaudeArtifactListPage> {
  const page = await callRuntimeRpc<ClaudeArtifactListPage>(
    target,
    'artifacts.claude.list',
    cursor ? { cursor } : {},
    LIST_OPTIONS
  )
  return Array.isArray(page?.records) ? page : { records: [] }
}

function appendRecords(
  current: readonly ClaudeArtifactRecord[],
  incoming: readonly ClaudeArtifactRecord[]
): readonly ClaudeArtifactRecord[] {
  const known = new Set(current.map((record) => record.id))
  return [...current, ...incoming.filter((record) => !known.has(record.id))]
}

/** Claude artifacts this computer's runtime and the active workspace's host hold, kept fresh by
 *  the app's changes poller. A host without the methods lists nothing. */
export function useClaudeArtifactCatalog(): {
  entries: readonly ClaudeArtifactCatalogEntry[]
  hasMore: boolean
  loading: boolean
  loadingMore: boolean
  reload: () => Promise<void>
  loadMore: () => Promise<void>
  remove: (entry: ClaudeArtifactCatalogEntry) => void
} {
  const activeTarget = useStableClaudeArtifactTarget(useActiveWorkspaceOwnerTarget(LOCAL))
  const targets = useMemo(
    () => (activeTarget.kind === 'local' ? [LOCAL] : [LOCAL, activeTarget]),
    [activeTarget]
  )
  useClaudeArtifactChangesTarget(LOCAL)
  useClaudeArtifactChangesTarget(activeTarget)
  const [pages, setPages] = useState<Record<string, HostPage>>({})
  const [loading, setLoading] = useState(false)
  const [loadingMore, setLoadingMore] = useState(false)
  const sequence = useRef(0)

  const reload = useCallback(async (): Promise<void> => {
    const current = ++sequence.current
    setLoading(true)
    const results = await Promise.allSettled(targets.map((target) => listPage(target)))
    if (current !== sequence.current) {
      return
    }
    const next: Record<string, HostPage> = {}
    targets.forEach((target, index) => {
      const result = results[index]
      next[claudeArtifactTargetKey(target)] =
        result?.status === 'fulfilled'
          ? { target, records: result.value.records, nextCursor: result.value.nextCursor }
          : { target, records: [] }
    })
    setPages(next)
    setLoading(false)
    setLoadingMore(false)
  }, [targets])

  useEffect(() => {
    void reload()
    return () => {
      sequence.current += 1
    }
  }, [reload])

  useClaudeArtifactChangesSubscription((_page, from) => {
    const key = claudeArtifactTargetKey(from)
    if (targets.some((target) => claudeArtifactTargetKey(target) === key)) {
      void reload()
    }
  })

  const loadMore = useCallback(async (): Promise<void> => {
    const pending = Object.entries(pages).filter(([, page]) => page.nextCursor)
    if (pending.length === 0 || loadingMore) {
      return
    }
    const current = sequence.current
    setLoadingMore(true)
    const results = await Promise.allSettled(
      pending.map(([, page]) => listPage(page.target, page.nextCursor))
    )
    if (current !== sequence.current) {
      return
    }
    setPages((previous) => {
      const next = { ...previous }
      pending.forEach(([key, page], index) => {
        const result = results[index]
        const held = next[key]
        if (!held || result?.status !== 'fulfilled') {
          return
        }
        next[key] = {
          target: held.target,
          records: appendRecords(held.records, result.value.records),
          // A repeated cursor would load the same page forever.
          nextCursor:
            result.value.nextCursor && result.value.nextCursor !== page.nextCursor
              ? result.value.nextCursor
              : undefined
        }
      })
      return next
    })
    setLoadingMore(false)
  }, [loadingMore, pages])

  const remove = useCallback((entry: ClaudeArtifactCatalogEntry): void => {
    const key = claudeArtifactTargetKey(entry.target)
    setPages((previous) => {
      const held = previous[key]
      return held
        ? {
            ...previous,
            [key]: {
              ...held,
              records: held.records.filter((record) => record.id !== entry.record.id)
            }
          }
        : previous
    })
  }, [])

  const entries = useMemo(
    () =>
      Object.values(pages)
        .flatMap((page) => page.records.map((record) => ({ record, target: page.target })))
        .sort((a, b) => Date.parse(b.record.updatedAt) - Date.parse(a.record.updatedAt)),
    [pages]
  )
  const hasMore = Object.values(pages).some((page) => Boolean(page.nextCursor))
  return { entries, hasMore, loading, loadingMore, reload, loadMore, remove }
}
