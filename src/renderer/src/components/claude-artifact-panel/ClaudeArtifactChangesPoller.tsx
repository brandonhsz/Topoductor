import { useEffect, useRef } from 'react'
import type { ClaudeArtifactChangesPage } from '../../../../shared/artifacts/claude-artifacts'
import type { RuntimeClientTarget } from '../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import { useActiveWorkspaceOwnerTarget } from '@/runtime/rpc/targets/use-worktree-runtime-target'
import { installWindowVisibilityInterval } from '@/lib/window-activity/window-visibility-interval'
import { useAppStore } from '@/store'
import {
  CLAUDE_ARTIFACT_CHANGES_INTERVAL_MS,
  createClaudeArtifactChangesPoller,
  publishClaudeArtifactChanges,
  watchedClaudeArtifactTargets
} from './claude-artifact-changes'

const LOCAL: RuntimeClientTarget = { kind: 'local' }

/** The app's one reader of `artifacts.claude.changes`: the active workspace's host and every host
 *  a mounted card or panel watches, every 3 s while the window is visible. */
export function ClaudeArtifactChangesPoller(): null {
  const activeTarget = useActiveWorkspaceOwnerTarget(LOCAL)
  const activeTargetRef = useRef(activeTarget)
  useEffect(() => {
    activeTargetRef.current = activeTarget
  }, [activeTarget])
  useEffect(() => {
    const poller = createClaudeArtifactChangesPoller({
      call: (target, afterSeq) =>
        callRuntimeRpc<ClaudeArtifactChangesPage>(
          target,
          'artifacts.claude.changes',
          { afterSeq },
          { suppressFeatureInteraction: true, reuseRecentCompatibilityFailure: true }
        ),
      apply: (page, target) => {
        useAppStore.getState().applyClaudeArtifactChanges(page)
        publishClaudeArtifactChanges(page, target)
      }
    })
    return installWindowVisibilityInterval({
      intervalMs: CLAUDE_ARTIFACT_CHANGES_INTERVAL_MS,
      run: () => {
        void poller.poll([activeTargetRef.current, ...watchedClaudeArtifactTargets()])
      }
    })
  }, [])
  return null
}
