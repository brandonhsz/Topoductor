import { useCallback, useEffect, useEffectEvent, useState } from 'react'
import type {
  ClaudeArtifactOperation,
  ClaudeArtifactRecord,
  ClaudeArtifactView
} from '../../../../shared/artifacts/claude-artifacts'
import type { RuntimeClientTarget } from '../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import {
  claudeArtifactTargetKey,
  useClaudeArtifactChangesSubscription,
  useClaudeArtifactChangesTarget
} from './claude-artifact-changes'

export type ClaudeArtifactRead<T> =
  | { status: 'loading' }
  | { status: 'ready'; value: T }
  /** The host has no such record (yet), or cannot answer. */
  | { status: 'not-found' }
  | { status: 'error' }

// A signed URL is renewed this long before it expires, so a reload never meets a 403.
const VIEW_RENEW_LEAD_MS = 60_000
const MIN_VIEW_RENEW_MS = 5_000

/** Rereads whenever the host reports a change to this record; returns the bump counter. */
function useRecordRevision(target: RuntimeClientTarget | null, recordId: string | null): number {
  const [revision, setRevision] = useState(0)
  useClaudeArtifactChangesTarget(target)
  useClaudeArtifactChangesSubscription((page, from) => {
    if (
      target &&
      recordId &&
      claudeArtifactTargetKey(from) === claudeArtifactTargetKey(target) &&
      page.changes.some((change) => change.recordId === recordId)
    ) {
      setRevision((value) => value + 1)
    }
  })
  return revision
}

type Held<T> = { key: string; read: ClaudeArtifactRead<T> }

function useOperationRead<T>(
  key: string | null,
  load: () => Promise<ClaudeArtifactOperation<T>>,
  revision: number
): { read: ClaudeArtifactRead<T>; reload: () => void } {
  const [held, setHeld] = useState<Held<T> | null>(null)
  const [tick, setTick] = useState(0)
  // `key` names everything `load` reads, so a fresh closure for the same key is no new read.
  const loadCurrent = useEffectEvent(load)
  useEffect(() => {
    if (key === null) {
      return
    }
    let cancelled = false
    loadCurrent().then(
      (result) => {
        if (!cancelled) {
          setHeld({
            key,
            read: result.status === 'ok' ? { status: 'ready', value: result.value } : result
          })
        }
      },
      () => {
        // A failed reread keeps the last answer rather than blanking what was shown.
        if (!cancelled) {
          setHeld((last) =>
            last?.key === key && last.read.status === 'ready'
              ? last
              : { key, read: { status: 'error' } }
          )
        }
      }
    )
    return () => {
      cancelled = true
    }
  }, [key, revision, tick])
  const read: ClaudeArtifactRead<T> =
    key !== null && held?.key === key ? held.read : { status: 'loading' }
  const reload = useCallback(() => setTick((value) => value + 1), [])
  return { read, reload }
}

/** The host's record for an artifact; follows its changes. */
export function useClaudeArtifactRecord(
  target: RuntimeClientTarget | null,
  recordId: string | null
): ClaudeArtifactRead<ClaudeArtifactRecord> {
  const revision = useRecordRevision(target, recordId)
  const key = target && recordId ? `${claudeArtifactTargetKey(target)}\n${recordId}` : null
  return useOperationRead(
    key,
    () =>
      callRuntimeRpc<ClaudeArtifactOperation<ClaudeArtifactRecord>>(
        target!,
        'artifacts.claude.get',
        { id: recordId! },
        { suppressFeatureInteraction: true }
      ),
    revision
  ).read
}

/** How to draw one version (null: the newest). A signed copy URL is renewed before it expires. */
export function useClaudeArtifactView(
  target: RuntimeClientTarget | null,
  recordId: string | null,
  versionId: string | null,
  enabled = true
): { read: ClaudeArtifactRead<ClaudeArtifactView>; reload: () => void } {
  const revision = useRecordRevision(enabled ? target : null, recordId)
  const key =
    enabled && target && recordId
      ? `${claudeArtifactTargetKey(target)}\n${recordId}\n${versionId ?? ''}`
      : null
  const result = useOperationRead(
    key,
    () =>
      callRuntimeRpc<ClaudeArtifactOperation<ClaudeArtifactView>>(
        target!,
        'artifacts.claude.view',
        versionId ? { id: recordId!, versionId } : { id: recordId! },
        { suppressFeatureInteraction: true }
      ),
    revision
  )
  const expiresAt =
    result.read.status === 'ready' && result.read.value.mode === 'topo-copy'
      ? result.read.value.expiresAt
      : null
  const { reload } = result
  useEffect(() => {
    if (!expiresAt) {
      return
    }
    const due = Date.parse(expiresAt) - VIEW_RENEW_LEAD_MS - Date.now()
    const timer = window.setTimeout(reload, Math.max(MIN_VIEW_RENEW_MS, due))
    return () => window.clearTimeout(timer)
  }, [expiresAt, reload])
  return result
}
