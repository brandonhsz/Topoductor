import { normalizeWorkspaceCreatorProvenance } from '../../../../shared/workspace/identity/workspace-creator-provenance'
import type { LimitedPairedAccess } from '../callers/rpc-caller-scope'

/** Runtime lookups ownership needs; workspace creator provenance is the persisted owner record. */
export type LimitedAccessRuntime = {
  parts: {
    queries: { showTerminal(handle: string): Promise<{ worktreeId: string }> }
    catalog: {
      showManagedWorktree(
        selector: string,
        requiredHostId?: undefined,
        options?: { matchFolders?: boolean }
      ): Promise<{ creatorProvenance?: unknown }>
    }
    host: {
      openAgentSessionRecordStore(): Promise<{
        getRecord(sessionId: string): { location: { workspaceId: string } } | null
      }>
    }
  }
}

export class LimitedAccessDenied extends Error {}

export type LimitedAccessOwnership = {
  requireWorkspace(selector: string | undefined): Promise<void>
  requireTerminal(handle: string | undefined): Promise<void>
  requireAgentSession(sessionId: string | undefined): Promise<void>
}

const NOT_OWNED =
  'This link has limited access: it can use only workspaces, terminals and sessions it created here.'

/** Terminals and sessions belong to the workspace they run in, so one owner record covers all three. */
export function createLimitedAccessOwnership(
  runtime: LimitedAccessRuntime,
  limited: LimitedPairedAccess
): LimitedAccessOwnership {
  const owners = new Set(limited.ownerDeviceIds)
  const requireWorkspace = async (selector: string | undefined): Promise<void> => {
    if (!selector) {
      throw new LimitedAccessDenied(NOT_OWNED)
    }
    let creator: unknown
    try {
      creator = (
        await runtime.parts.catalog.showManagedWorktree(selector, undefined, { matchFolders: true })
      ).creatorProvenance
    } catch {
      // Unresolvable selectors must not reveal whether a workspace exists.
      throw new LimitedAccessDenied(NOT_OWNED)
    }
    const provenance = normalizeWorkspaceCreatorProvenance(creator)
    if (provenance?.kind !== 'paired-device' || !owners.has(provenance.deviceId)) {
      throw new LimitedAccessDenied(NOT_OWNED)
    }
  }
  const workspaceOf = async (
    resolve: () => Promise<string | null | undefined>
  ): Promise<string | undefined> => {
    try {
      return (await resolve()) ?? undefined
    } catch {
      return undefined
    }
  }
  return {
    requireWorkspace,
    requireTerminal: async (handle) =>
      requireWorkspace(
        handle
          ? await workspaceOf(
              async () => `id:${(await runtime.parts.queries.showTerminal(handle)).worktreeId}`
            )
          : undefined
      ),
    requireAgentSession: async (sessionId) =>
      requireWorkspace(
        sessionId
          ? await workspaceOf(async () => {
              const record = (await runtime.parts.host.openAgentSessionRecordStore()).getRecord(
                sessionId
              )
              return record ? `id:${record.location.workspaceId}` : null
            })
          : undefined
      )
  }
}
