import { useSyncExternalStore } from 'react'
import { useAppStore } from '@/store'
import type { AppState } from '@/store/types'
import { subscribeAppStoreKeys, type AppStoreKey } from '@/store/use-app-store-keys'
import { selectWorktreesByRepo } from '@/store/workspaces/catalog/workspace-record-fields'
import type { LineageChildRef } from '../../../../../../shared/sidebar-list/row-types'
import type { WorktreeStatus } from '../../../../../../shared/worktree/row-display/worktree-status-rollup'
import { selectWorktreeActivityStatus } from './use-worktree-activity-status'
import { worktreeActivityKey } from './use-worktree-activity-statuses'

export function readAggregateStatusSliceInputs(state: AppState): readonly unknown[] {
  return [
    state.agentStatusByPaneKey,
    state.agentStatusEpoch,
    state.tabsByWorktree,
    state.browserTabsByWorktree,
    state.unifiedTabsByWorktree,
    state.structuredChatSleptAtByPaneKey,
    state.ptyIdsByTabId,
    state.runtimePaneTitlesByTabId,
    state.terminalLayoutsByTabId,
    state.paneForegroundAgentByPaneKey,
    state.wslHostStatuses,
    state.repos,
    selectWorktreesByRepo(state),
    state.migrationUnsupportedByPtyId,
    state.runtimeAgentOrchestrationByPaneKey,
    state.runtimeEnvironments
  ]
}

// Every field readAggregateStatusSliceInputs reads; a status can change only when one of them does.
const STATUS_INPUT_KEYS: readonly AppStoreKey[] = [
  'agentStatusByPaneKey',
  'agentStatusEpoch',
  'tabsByWorktree',
  'browserTabsByWorktree',
  'unifiedTabsByWorktree',
  'structuredChatSleptAtByPaneKey',
  'ptyIdsByTabId',
  'runtimePaneTitlesByTabId',
  'terminalLayoutsByTabId',
  'paneForegroundAgentByPaneKey',
  'wslHostStatuses',
  'repos',
  'worktreesByRepo',
  'migrationUnsupportedByPtyId',
  'runtimeAgentOrchestrationByPaneKey',
  'runtimeEnvironments'
]

const subscribeToStatusInputs = (listener: () => void): (() => void) =>
  subscribeAppStoreKeys(STATUS_INPUT_KEYS, listener)

/** Reads a status-match selector, re-rendering only when its stable set changes. */
export function useWorktreeStatusMatches(
  select: (state: AppState) => ReadonlySet<string>
): ReadonlySet<string> {
  const read = (): ReadonlySet<string> => select(useAppStore.getState())
  return useSyncExternalStore(subscribeToStatusInputs, read, read)
}

export function sameSliceInputs(left: readonly unknown[], right: readonly unknown[]): boolean {
  for (let i = 0; i < left.length; i += 1) {
    if (!Object.is(left[i], right[i])) {
      return false
    }
  }
  return true
}

const NO_MATCHES: ReadonlySet<string> = new Set()

/** The `worktreeActivityKey`s whose status matches; the set keeps its identity until its members change. */
export function createWorktreeStatusMatchSelector(
  refs: readonly LineageChildRef[],
  matches: (status: WorktreeStatus) => boolean
): (state: AppState) => ReadonlySet<string> {
  if (refs.length === 0) {
    return () => NO_MATCHES
  }
  let inputs: readonly unknown[] | null = null
  let result = NO_MATCHES
  return (state) => {
    const nextInputs = readAggregateStatusSliceInputs(state)
    if (inputs !== null && sameSliceInputs(inputs, nextInputs)) {
      return result
    }
    inputs = nextInputs
    const next = new Set<string>()
    for (const ref of refs) {
      if (matches(selectWorktreeActivityStatus(state, ref.id, ref.hostId))) {
        next.add(worktreeActivityKey(ref))
      }
    }
    if (next.size !== result.size || [...next].some((key) => !result.has(key))) {
      result = next
    }
    return result
  }
}
