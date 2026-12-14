import { useCallback } from 'react'
import type { RpcClient } from '../../transport/rpc/rpc-client-contract'
import type { Worktree } from '../../worktree/workspace-list/workspace-list-types'
import { worktreeLineageWrite } from '../host-screen-operations'

/** "Confirm parent" keeps an inferred parent as explicit; "Not related" hides the child again. */
export function useHostWorktreeLineageWrite(args: {
  clientForRow: (item: Worktree) => RpcClient | null
  fetchWorktrees: () => Promise<void>
  setActionError: (message: string) => void
}) {
  const { clientForRow, fetchWorktrees, setActionError } = args
  const writeWorktreeLineage = useCallback(
    async (item: Worktree, decision: 'confirm' | 'detach') => {
      const rowClient = clientForRow(item)
      if (!rowClient || (decision === 'confirm' && !item.parentWorktreeId)) {
        return
      }
      try {
        worktreeLineageWrite.interpret(
          await worktreeLineageWrite.request(rowClient, {
            worktree: `id:${item.worktreeId}`,
            ...(decision === 'confirm'
              ? { parentWorktree: `id:${item.parentWorktreeId}` }
              : { noParent: true })
          })
        )
      } catch (error) {
        setActionError(error instanceof Error ? error.message : String(error))
      }
      void fetchWorktrees()
    },
    [clientForRow, fetchWorktrees, setActionError]
  )
  return { writeWorktreeLineage }
}
