import { useQueries } from '@tanstack/react-query'
import type { RpcClient } from '../transport/rpc/rpc-client-contract'
import type { ConnectionState } from '../transport/connection/connection-state'
import { RpcRefusedError } from '../transport/rpc/rpc-refused-error'
import { isMobileMethodUnavailableError } from '../transport/rpc/mobile-method-unavailable'
import { workflowRunsListRead, type PhoneWorkflowRunSummary } from './workflow-run-operations'

// A run at «Your turn» is what the phone is for, so the shown tab reads often and a hidden one keeps the badge honest.
const ACTIVE_POLL_MS = 5_000
const BACKGROUND_POLL_MS = 60_000

export type HomeWorkflowRun = PhoneWorkflowRunSummary & { hostId: string }

export type HomeWorkflowRuns = {
  runs: readonly HomeWorkflowRun[]
  /** Runs at «Your turn», newest first. */
  waiting: readonly HomeWorkflowRun[]
  loaded: boolean
  /** Connected computers whose Topo predates the phone's Workflows. */
  outdatedHostIds: readonly string[]
  refetch: () => Promise<void>
}

export function homeWorkflowRunsQueryKey(hostId: string) {
  return ['home-workflow-runs', hostId] as const
}

/** Every connected computer's Workflows runs, newest first. */
export function useHomeWorkflowRuns(
  clients: readonly { hostId: string; client: RpcClient; state: ConnectionState }[],
  active: boolean
): HomeWorkflowRuns {
  const connected = clients.filter((entry) => entry.state === 'connected')
  const results = useQueries({
    queries: connected.map((entry) => ({
      queryKey: homeWorkflowRunsQueryKey(entry.hostId),
      queryFn: async () =>
        workflowRunsListRead.interpret(await workflowRunsListRead.request(entry.client, {})),
      refetchInterval: active ? ACTIVE_POLL_MS : BACKGROUND_POLL_MS,
      retry: false
    }))
  })
  const outdatedKey = results
    .map((result, index) =>
      result.error instanceof RpcRefusedError &&
      isMobileMethodUnavailableError(result.error.code, result.error.message)
        ? connected[index]?.hostId
        : null
    )
    .filter((hostId): hostId is string => hostId != null)
    .join(',')
  const runs = results
    .flatMap((result, index) => {
      const hostId = connected[index]?.hostId
      return hostId && result.data ? result.data.map((run) => ({ ...run, hostId })) : []
    })
    .toSorted((a, b) => b.updatedAt - a.updatedAt)
  return {
    runs,
    waiting: runs.filter((run) => run.status === 'waiting' || run.pendingCount > 0),
    loaded: results.every((result) => !result.isPending),
    outdatedHostIds: outdatedKey === '' ? [] : outdatedKey.split(','),
    refetch: async () => {
      await Promise.all(results.map((result) => result.refetch()))
    }
  }
}
