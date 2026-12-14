import { useEffect, useEffectEvent, useMemo } from 'react'
import type { ClaudeArtifactChangesPage } from '../../../../shared/artifacts/claude-artifacts'
import type { RuntimeClientTarget } from '../../../../shared/remote-runtime/host-catalog/runtime-client-target'

export const CLAUDE_ARTIFACT_CHANGES_INTERVAL_MS = 3_000
const MAX_BACKOFF_MS = 5 * 60_000

export type ClaudeArtifactChangesListener = (
  page: ClaudeArtifactChangesPage,
  target: RuntimeClientTarget
) => void

export function claudeArtifactTargetKey(target: RuntimeClientTarget): string {
  return target.kind === 'local' ? 'local' : `environment:${target.environmentId}`
}

const watched = new Map<string, { target: RuntimeClientTarget; count: number }>()
const listeners = new Set<ClaudeArtifactChangesListener>()

/** Asks the app's one poller to also read this host's changes until the returned stop runs. */
export function watchClaudeArtifactChangesTarget(target: RuntimeClientTarget): () => void {
  const key = claudeArtifactTargetKey(target)
  const entry = watched.get(key) ?? { target, count: 0 }
  entry.count += 1
  watched.set(key, entry)
  let stopped = false
  return () => {
    if (stopped) {
      return
    }
    stopped = true
    entry.count -= 1
    if (entry.count <= 0) {
      watched.delete(key)
    }
  }
}

export function watchedClaudeArtifactTargets(): RuntimeClientTarget[] {
  return [...watched.values()].map(({ target }) => target)
}

export function subscribeClaudeArtifactChanges(
  listener: ClaudeArtifactChangesListener
): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function publishClaudeArtifactChanges(
  page: ClaudeArtifactChangesPage,
  target: RuntimeClientTarget
): void {
  if (page.changes.length === 0) {
    return
  }
  for (const listener of listeners) {
    listener(page, target)
  }
}

/** Hears every changes page the app's poller reads, without a poller of its own. */
export function useClaudeArtifactChangesSubscription(
  listener: ClaudeArtifactChangesListener
): void {
  const onChanges = useEffectEvent(listener)
  useEffect(() => subscribeClaudeArtifactChanges((page, target) => onChanges(page, target)), [])
}

const LOCAL_TARGET: RuntimeClientTarget = { kind: 'local' }

/** One object per host across renders, so effects on it rerun only when the host changes. */
export function useStableClaudeArtifactTarget(target: RuntimeClientTarget): RuntimeClientTarget
export function useStableClaudeArtifactTarget(
  target: RuntimeClientTarget | null
): RuntimeClientTarget | null
export function useStableClaudeArtifactTarget(
  target: RuntimeClientTarget | null
): RuntimeClientTarget | null {
  const environmentId = target?.kind === 'environment' ? target.environmentId : null
  const local = target?.kind === 'local'
  return useMemo(
    () =>
      environmentId !== null ? { kind: 'environment', environmentId } : local ? LOCAL_TARGET : null,
    [environmentId, local]
  )
}

/** Keeps a host in the poller's rounds while the caller is mounted; null watches nothing. */
export function useClaudeArtifactChangesTarget(target: RuntimeClientTarget | null): void {
  const stable = useStableClaudeArtifactTarget(target)
  useEffect(() => (stable ? watchClaudeArtifactChangesTarget(stable) : undefined), [stable])
}

type HostPosition = {
  /** Null until the host first answers; that answer is the baseline, not news. */
  afterSeq: number | null
  failures: number
  retryAt: number
}

export function createClaudeArtifactChangesPoller(deps: {
  call: (target: RuntimeClientTarget, afterSeq: number) => Promise<ClaudeArtifactChangesPage>
  apply: (page: ClaudeArtifactChangesPage, target: RuntimeClientTarget) => void
  now?: () => number
}): { poll: (targets: readonly RuntimeClientTarget[]) => Promise<void> } {
  const now = deps.now ?? Date.now
  const positions = new Map<string, HostPosition>()
  let inFlight = false

  const pollOne = async (target: RuntimeClientTarget): Promise<void> => {
    const key = claudeArtifactTargetKey(target)
    const position = positions.get(key) ?? { afterSeq: null, failures: 0, retryAt: 0 }
    positions.set(key, position)
    if (position.retryAt > now()) {
      return
    }
    try {
      const page = await deps.call(target, position.afterSeq ?? 0)
      position.failures = 0
      position.retryAt = 0
      if (position.afterSeq === null) {
        position.afterSeq = page.seq
        return
      }
      if (page.seq < position.afterSeq) {
        // The host restarted its log; everything in the new one is unseen.
        position.afterSeq = 0
        return
      }
      position.afterSeq = page.seq
      if (page.changes.length > 0) {
        deps.apply(page, target)
      }
    } catch {
      // An older host without the method, or one offline, is asked less and less often.
      position.retryAt =
        now() +
        Math.min(CLAUDE_ARTIFACT_CHANGES_INTERVAL_MS * 2 ** position.failures, MAX_BACKOFF_MS)
      position.failures += 1
    }
  }

  return {
    poll: async (targets) => {
      if (inFlight) {
        return
      }
      inFlight = true
      try {
        const unique = new Map(targets.map((target) => [claudeArtifactTargetKey(target), target]))
        await Promise.all([...unique.values()].map(pollOne))
      } finally {
        inFlight = false
      }
    }
  }
}
