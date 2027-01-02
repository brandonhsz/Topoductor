import { useCallback, useState, type ReactElement } from 'react'
import { Alert } from 'react-native'
import { parseExecutionHostId, type ExecutionHostId } from '#shared/execution-host/execution-host'
import { ARCHIVE_HOOK_FAILED_REMOVAL_CODE } from '#shared/worktree/removal/archive-hook-removal-gate'
import { BottomDrawer } from '../../components/bottom-drawer/BottomDrawer'
import { BottomDrawerModalHost } from '../../components/bottom-drawer/bottom-drawer-modal-host'
import { decideArchiveHookRun } from '../../host-screen/workspace-actions/archive-hook-run-decision'
import {
  deleteFailureReason,
  keptMessage
} from '../../host-screen/workspace-actions/use-worktree-delete-failure'
import { WorkspaceDeleteConfirmSheet } from '../../host-screen/workspace-actions/workspace-delete-confirm-sheet'
import { requestWorktreeRemove } from '../../host-screen/workspace-actions/worktree-remove-request'
import { translate } from '../../i18n/mobile-i18n'
import { triggerError } from '../../platform/haptics/haptics'
import type { RpcClient } from '../../transport/rpc/rpc-client-contract'
import { markRowDelete } from '../../worktree/catalog/row-deletes'
import { scopeRpcClientToExecutionHost } from '../../worktree/execution-hosts/execution-host-scoped-rpc-client'
import type { Worktree } from '../../worktree/workspace-list/workspace-list-types'

/** A workspace Home lists, reached through the paired computer `pairedHostId`. */
type HomeWorkspaceDeleteTarget = { pairedHostId: string; row: Worktree; computer?: string }

type Asked = HomeWorkspaceDeleteTarget & {
  desktopClient: RpcClient
  rowClient: RpcClient
  routeHost?: ExecutionHostId
}

const unreachable = () =>
  translate('common.loadError.unreachable', "Couldn't reach your computer. Try again.")

function tell(row: Worktree, message: string, kept = false): void {
  triggerError()
  const name = row.displayName || row.repo
  Alert.alert(
    kept
      ? translate('hostScreen.hostScreenOverlays.workspaceKept', 'Kept "{{name}}"', { name })
      : translate('hostScreen.hostScreenOverlays.deleteFailed', 'Failed to delete "{{name}}"', {
          name
        }),
    message
  )
}

/** The computer screen's delete, from Home: the same confirm, archive-script trust and host call.
 *  A script that still needs approval, or that failed, is left to the computer screen, which can ask. */
async function deleteAsked(
  asked: Asked,
  force: boolean,
  notify: (message: string) => void
): Promise<boolean> {
  const { pairedHostId, row, desktopClient, rowClient } = asked
  const name = row.displayName || row.repo
  // Shown at once: the archive-script check and the host's delete can take a while.
  markRowDelete(pairedHostId, row, 'asked')
  notify(translate('home.workspaceDelete.deleting', 'Deleting "{{name}}"…', { name }))
  const decision = await decideArchiveHookRun({
    hostId: pairedHostId,
    desktopClient,
    rowClient,
    repos: null,
    item: row
  })
  if (decision.kind === 'unreachable') {
    markRowDelete(pairedHostId, row, 'failed')
    tell(row, unreachable())
    return false
  }
  if (decision.kind === 'ask') {
    markRowDelete(pairedHostId, row, 'failed')
    tell(
      row,
      translate(
        'home.workspaceDelete.archiveApproval',
        "Its project's archive script needs your approval first. Delete it from the computer's workspace list."
      ),
      true
    )
    return false
  }
  const hooks =
    decision.kind === 'run'
      ? {
          runHooks: true,
          ...(decision.approvedArchiveHash
            ? { approvedArchiveHash: decision.approvedArchiveHash }
            : {})
        }
      : { runHooks: false }
  try {
    const result = await requestWorktreeRemove(rowClient, row, { ...hooks, force }, () => {})
    if (result.accepted) {
      markRowDelete(pairedHostId, row, 'accepted')
      notify(translate('home.workspaceDelete.deleted', 'Deleted "{{name}}"', { name }))
      return true
    }
    markRowDelete(pairedHostId, row, 'failed')
    if (result.kept) {
      tell(row, keptMessage(result.kept), true)
      return false
    }
    const reason = deleteFailureReason(result.refusal)
    tell(
      row,
      reason?.hostUpdate
        ? translate(
            'home.workspaceDelete.updateHost',
            'Update Topo on that computer to delete its workspaces from the phone.'
          )
        : result.refusal?.code === ARCHIVE_HOOK_FAILED_REMOVAL_CODE
          ? `${reason?.message ?? ''}\n\n${translate(
              'home.workspaceDelete.archiveApproval',
              "Its project's archive script needs your approval first. Delete it from the computer's workspace list."
            )}`
          : reason?.message || unreachable()
    )
    return false
  } catch {
    markRowDelete(pairedHostId, row, 'failed')
    tell(row, unreachable())
    return false
  }
}

/** Home's Delete for a workspace row: `ask` opens the confirm, `sheet` draws it. */
export function useHomeWorkspaceDelete(args: {
  clientOf: (pairedHostId: string) => RpcClient | null
  onDeleted: () => void
  notify: (message: string) => void
}): { ask: (target: HomeWorkspaceDeleteTarget) => void; sheet: ReactElement } {
  const { clientOf, onDeleted, notify } = args
  const [asked, setAsked] = useState<Asked | null>(null)
  const ask = useCallback(
    (target: HomeWorkspaceDeleteTarget) => {
      // Git can't remove a primary checkout, as the computer's menu says by leaving Delete out.
      if (target.row.isMainWorktree === true) {
        return
      }
      const desktopClient = clientOf(target.pairedHostId)
      if (!desktopClient) {
        tell(target.row, unreachable())
        return
      }
      // Only a server the computer relays to needs the call routed; its WSL host and itself answer directly.
      const parsed = parseExecutionHostId(target.row.hostId)
      const runtime = parsed?.kind === 'runtime' ? parsed.id : undefined
      setAsked({
        ...target,
        desktopClient,
        rowClient: runtime ? scopeRpcClientToExecutionHost(desktopClient, runtime) : desktopClient,
        ...(runtime ? { routeHost: runtime } : {})
      })
    },
    [clientOf]
  )
  const close = useCallback(() => setAsked(null), [])
  const sheet = (
    <BottomDrawerModalHost>
      <BottomDrawer visible={asked !== null} onClose={close}>
        {asked ? (
          <WorkspaceDeleteConfirmSheet
            row={asked.row}
            hostId={asked.pairedHostId}
            rowClient={asked.rowClient}
            routeHost={asked.routeHost}
            {...(asked.computer ? { computer: asked.computer } : {})}
            onCancel={close}
            onDelete={(force) => {
              setAsked(null)
              void deleteAsked(asked, force, notify).finally(onDeleted)
            }}
          />
        ) : null}
      </BottomDrawer>
    </BottomDrawerModalHost>
  )
  return { ask, sheet }
}
