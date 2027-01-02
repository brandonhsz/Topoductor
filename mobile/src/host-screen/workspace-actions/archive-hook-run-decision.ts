import type { PersistedTrustedTopoHooks } from '#shared/workspace-setup/topo-yaml-hook-types'
import { EMPTY_TOPO_HOOK_CONTENT_HASH } from '#shared/hashing/topo-hook-content-hash'
import { projectGroupIdFromRepoId } from '#shared/folder-workspaces/folder-workspace-worktree'
import { projectGroupHookTrustKey } from '#shared/workspace-setup/hooks/workspace-hook-owner'
import { isFolderWorkspaceInstanceId } from '#shared/worktree/id'
import { getWorktreeRowIdentity } from '../../worktree/row-presentation/worktree-host-row-identity'
import type { TopoHookTrustPrompt } from '../../components/hook-trust/TopoHookTrustDrawer'
import { newWorkspaceUiStateRead } from '../../new-workspace/creation/runtime/new-workspace-operations'
import {
  isTopoHookTrusted,
  usesVersionedTopoHookTrust,
  wasTopoHookPreviouslyApproved
} from '../../new-workspace/creation/setup-hook-trust'
import { hostRepoId } from '../../tasks/repositories/twin-repo-ids'
import type { RpcClient } from '../../transport/rpc/rpc-client-contract'
import type { RpcResponse } from '../../transport/rpc/rpc-wire-types'
import type { Worktree } from '../../worktree/workspace-list/workspace-list-types'
import { worktreeArchiveHookTrustRead } from '../host-screen-operations'
import type { RowClients } from './use-host-worktree-delete'

export type ArchiveHookDecision =
  | { kind: 'skip' }
  /** A read got no reply, so whether a script must run first is unknown. Only the script's asks the row's own host. */
  | { kind: 'unreachable'; read: 'script' | 'trust' }
  /** The hash is the approved version; whole-project trust and a project without a script have none. */
  | { kind: 'run'; approvedArchiveHash?: string }
  | {
      kind: 'ask'
      prompt: TopoHookTrustPrompt
      trust: PersistedTrustedTopoHooks
      repos: readonly { id: string }[] | null
    }

const READ_OPTIONS = { failWhenDisconnected: true } as const
// The row is hidden meanwhile, and the delete goes on without this answer.
const OPTIONAL_TRUST_READ_TIMEOUT_MS = 5_000

// Host refusals are replies; a request that throws or rejects got none.
async function replyOrNull(send: () => Promise<RpcResponse>): Promise<RpcResponse | null> {
  try {
    return await send()
  } catch {
    return null
  }
}

function isWholeProjectTrusted(
  trust: PersistedTrustedTopoHooks,
  repos: readonly { id: string }[] | null,
  repoId: string
): boolean {
  return !usesVersionedTopoHookTrust(repos, repoId) && Boolean(trust[hostRepoId(repoId)]?.all)
}

/** Unreadable trust counts as none: the delete goes on, and only a script that really appears is refused. */
async function readTrustOrNone(client: RpcClient): Promise<PersistedTrustedTopoHooks> {
  try {
    const ui = newWorkspaceUiStateRead.interpret(
      await newWorkspaceUiStateRead.request(client, undefined, {
        ...READ_OPTIONS,
        timeoutMs: OPTIONAL_TRUST_READ_TIMEOUT_MS
      })
    )
    return ui.accepted ? (ui.value?.trustedTopoHooks ?? {}) : {}
  } catch {
    return {}
  }
}

// Desktop's ensureHooksConfirmed('archive'): a script that cannot be inspected or checked against trust does not run.
export async function decideArchiveHookRun(
  args: RowClients & {
    repos: readonly { id: string }[] | null
    item: Worktree
    approvedArchiveHash?: string
  }
): Promise<ArchiveHookDecision> {
  const { repoId } = args.item
  const groupId = projectGroupIdFromRepoId(repoId)
  // Project-group hooks share desktop's host-scoped trust key so approvals match across clients.
  const trustRepoId = groupId
    ? projectGroupHookTrustKey({ id: groupId, executionHostId: args.item.hostId })
    : repoId
  try {
    const hooksReply = await replyOrNull(() =>
      worktreeArchiveHookTrustRead.request(args.rowClient, { repo: `id:${repoId}` }, READ_OPTIONS)
    )
    if (!hooksReply) {
      return { kind: 'unreachable', read: 'script' }
    }
    const hooks = worktreeArchiveHookTrustRead.interpret(hooksReply)
    if (!hooks.accepted || hooks.value === undefined) {
      return { kind: 'skip' }
    }
    const archiveTrust = hooks.value
    if (archiveTrust === null) {
      // As desktop: "no script" is what was approved, so one that appears before the delete is refused.
      return isWholeProjectTrusted(
        await readTrustOrNone(args.desktopClient),
        args.repos,
        trustRepoId
      )
        ? { kind: 'run' }
        : { kind: 'run', approvedArchiveHash: EMPTY_TOPO_HOOK_CONTENT_HASH }
    }
    if (archiveTrust.contentHash === args.approvedArchiveHash) {
      return { kind: 'run', approvedArchiveHash: archiveTrust.contentHash }
    }
    // Trust lives on the paired desktop, whichever host owns the workspace.
    const uiReply = await replyOrNull(() =>
      newWorkspaceUiStateRead.request(args.desktopClient, undefined, READ_OPTIONS)
    )
    if (!uiReply) {
      return { kind: 'unreachable', read: 'trust' }
    }
    const ui = newWorkspaceUiStateRead.interpret(uiReply)
    if (!ui.accepted) {
      return { kind: 'skip' }
    }
    const trust = ui.value?.trustedTopoHooks ?? {}
    const { sharedFolder } = archiveTrust
    // Folder workspaces share their project's folder; hosts too old to name it still mark the row.
    const sharedFolderArchive =
      sharedFolder !== undefined ||
      groupId !== null ||
      isFolderWorkspaceInstanceId(args.item.worktreeId)
    if (
      isTopoHookTrusted(trust, args.repos, trustRepoId, 'archive', archiveTrust.contentHash, {
        sharedFolderArchive
      })
    ) {
      return isWholeProjectTrusted(trust, args.repos, trustRepoId)
        ? { kind: 'run' }
        : { kind: 'run', approvedArchiveHash: archiveTrust.contentHash }
    }
    return {
      kind: 'ask',
      trust,
      repos: args.repos,
      prompt: {
        kind: 'archive',
        repoId: trustRepoId,
        repoName: args.item.repo,
        workspace: {
          id: getWorktreeRowIdentity(args.item),
          name: args.item.displayName || args.item.repo
        },
        scriptContent: archiveTrust.scriptContent,
        contentHash: archiveTrust.contentHash,
        changed: args.approvedArchiveHash !== undefined,
        previouslyApproved: wasTopoHookPreviouslyApproved(trust, trustRepoId, 'archive'),
        versionOnly: usesVersionedTopoHookTrust(args.repos, trustRepoId),
        ...(sharedFolderArchive ? { sharedFolder: sharedFolder ?? null } : {})
      }
    }
  } catch {
    return { kind: 'skip' }
  }
}
