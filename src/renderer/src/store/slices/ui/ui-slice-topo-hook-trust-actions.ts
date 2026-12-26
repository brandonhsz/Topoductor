import { toast } from 'sonner'
import { translate } from '@/i18n/i18n'
import type { UISlice } from './ui-slice-contract'
import type { UiMutateTopoHookTrustParams } from '../../../../../shared/rpc-contract/client-ui/client-ui-hook-trust-params'
import type { PersistedTrustedTopoHooks } from '../../../../../shared/workspace-setup/topo-yaml-hook-types'
import { getRepoExecutionHostId } from '../../../../../shared/execution-host/execution-host'
import {
  applyTopoHookTrustMutation,
  isPairedRuntimeHostId,
  syncPairedHostTopoHookTrustMutation
} from '../../../runtime/repo-hooks/remote-topo-hook-trust'
import { sanitizeTrustedTopoHooks } from './ui-slice-hydration-sanitizers'
import type { AppStoreGet, AppStoreSet } from '../../types'

async function restoreLocalHookTrustFromHost(
  set: AppStoreSet,
  fallback: PersistedTrustedTopoHooks
): Promise<void> {
  try {
    const uiGet = typeof window !== 'undefined' ? window.api?.ui?.get : undefined
    if (typeof uiGet === 'function') {
      const ui = await uiGet()
      set({ trustedTopoHooks: sanitizeTrustedTopoHooks(ui?.trustedTopoHooks) })
      return
    }
  } catch {
    // Fall back to pre-mutation snapshot if reading host UI fails.
  }
  set({ trustedTopoHooks: fallback })
}

function showLocalSaveError(silent?: boolean): void {
  if (silent) {
    return
  }
  toast.error(translate('worktree.archiveTrust.saveFailed', "Couldn't save topo.yaml approval."), {
    description: translate(
      'worktree.archiveTrust.saveFailedDescription',
      'Check that the repository host is reachable, then try again.'
    )
  })
}

function persistLocalHookTrustMutation(
  set: AppStoreSet,
  mutation: UiMutateTopoHookTrustParams,
  options?: { silent?: boolean; force?: boolean }
): Promise<PersistedTrustedTopoHooks | null> | undefined {
  const runtimeCall = typeof window !== 'undefined' ? window.api?.runtime?.call : undefined
  if (typeof runtimeCall === 'function') {
    let previousLocal: PersistedTrustedTopoHooks = {}
    if (mutation.action === 'clear') {
      // Clear optimistically (fail-closed); approvals wait until durable persistence confirms.
      set((s) => {
        previousLocal = s.trustedTopoHooks
        const next = applyTopoHookTrustMutation(s.trustedTopoHooks, mutation)
        return next === s.trustedTopoHooks ? s : { trustedTopoHooks: next }
      })
    } else {
      set((s) => {
        previousLocal = s.trustedTopoHooks
        return s
      })
    }
    return runtimeCall({ method: 'ui.mutateTopoHookTrust', params: mutation })
      .then(async (response) => {
        if (response && typeof response === 'object' && 'ok' in response && response.ok) {
          const result = 'result' in response ? response.result : undefined
          const ui =
            result &&
            typeof result === 'object' &&
            'ui' in result &&
            result.ui &&
            typeof result.ui === 'object'
              ? result.ui
              : undefined
          const persisted = sanitizeTrustedTopoHooks(
            ui && 'trustedTopoHooks' in ui ? ui.trustedTopoHooks : undefined
          )
          set({ trustedTopoHooks: persisted })
          return persisted
        }
        await restoreLocalHookTrustFromHost(set, previousLocal)
        showLocalSaveError(options?.silent)
        return null
      })
      .catch(async (error) => {
        console.error('[topo-hook-trust] failed to persist local trust:', error)
        await restoreLocalHookTrustFromHost(set, previousLocal)
        showLocalSaveError(options?.silent)
        return null
      })
  }
  if (options?.force && mutation.action === 'clear') {
    // Derive forced desktop clears from authoritative desktop UI so an incomplete hydrated
    // renderer map cannot delete unrelated approvals or restore revoked entries.
    let previousLocal: PersistedTrustedTopoHooks = {}
    set((s) => {
      previousLocal = s.trustedTopoHooks
      const next = applyTopoHookTrustMutation(s.trustedTopoHooks, mutation)
      return next === s.trustedTopoHooks ? s : { trustedTopoHooks: next }
    })
    const uiGet = typeof window !== 'undefined' ? window.api?.ui?.get : undefined
    if (typeof uiGet === 'function') {
      return uiGet()
        .then(async (ui) => {
          const persisted = sanitizeTrustedTopoHooks(ui?.trustedTopoHooks)
          const next = applyTopoHookTrustMutation(persisted, mutation)
          if (next === persisted) {
            set({ trustedTopoHooks: persisted })
            return persisted
          }
          await window.api.ui.set({ trustedTopoHooks: next })
          set({ trustedTopoHooks: next })
          return next
        })
        .catch(async (error) => {
          console.error('[topo-hook-trust] failed to persist local trust:', error)
          await restoreLocalHookTrustFromHost(set, previousLocal)
          showLocalSaveError(options?.silent)
          return null
        })
    }
    const nextFallback = applyTopoHookTrustMutation(previousLocal, mutation)
    if (nextFallback === previousLocal) {
      return Promise.resolve(previousLocal)
    }
    return window.api.ui
      .set({ trustedTopoHooks: nextFallback })
      .then(() => nextFallback)
      .catch(async (error) => {
        console.error('[topo-hook-trust] failed to persist local trust:', error)
        await restoreLocalHookTrustFromHost(set, previousLocal)
        showLocalSaveError(options?.silent)
        return null
      })
  }
  let previousLocal: PersistedTrustedTopoHooks = {}
  let nextLocal: PersistedTrustedTopoHooks | null = null
  set((s) => {
    previousLocal = s.trustedTopoHooks
    const next = applyTopoHookTrustMutation(s.trustedTopoHooks, mutation)
    if (next === s.trustedTopoHooks) {
      return s
    }
    nextLocal = next
    return { trustedTopoHooks: next }
  })
  if (nextLocal === null) {
    return undefined
  }
  const submitted = nextLocal
  return window.api.ui
    .set({ trustedTopoHooks: submitted })
    .then(() => submitted)
    .catch(async (error) => {
      console.error('[topo-hook-trust] failed to persist local trust:', error)
      await restoreLocalHookTrustFromHost(set, previousLocal)
      showLocalSaveError(options?.silent)
      return null
    })
}

export function createTopoHookTrustActions(
  set: AppStoreSet,
  get: AppStoreGet
): Pick<
  UISlice,
  | 'trustedTopoHooks'
  | 'markTopoHookScriptConfirmed'
  | 'markTopoHookRepoAlwaysTrusted'
  | 'clearTopoHookTrustForRepo'
> {
  return {
    trustedTopoHooks: {},
    markTopoHookScriptConfirmed: (repoId, kind, contentHash, hostId, options) => {
      const mutation: UiMutateTopoHookTrustParams = { action: 'confirm', repoId, kind, contentHash }
      if (isPairedRuntimeHostId(hostId)) {
        return syncPairedHostTopoHookTrustMutation(hostId, mutation, options)
      }
      return persistLocalHookTrustMutation(set, mutation)
    },
    markTopoHookRepoAlwaysTrusted: (repoId, hostId, options) => {
      const mutation: UiMutateTopoHookTrustParams = { action: 'alwaysTrust', repoId }
      if (isPairedRuntimeHostId(hostId)) {
        return syncPairedHostTopoHookTrustMutation(hostId, mutation, options)
      }
      return persistLocalHookTrustMutation(set, mutation)
    },
    clearTopoHookTrustForRepo: (repoId, hostId, options) => {
      const mutation: UiMutateTopoHookTrustParams = { action: 'clear', repoId }
      if (isPairedRuntimeHostId(hostId)) {
        // Also sweep any legacy pre-1.4.313 desktop trust residue whenever no local/SSH repo shares
        // this ID so relayed mobile archive checks cannot keep honoring a revoked approval.
        const hasDesktopRepoWithSameId = get().repos.some(
          (repo) => repo.id === repoId && !isPairedRuntimeHostId(getRepoExecutionHostId(repo))
        )
        const serverClear = syncPairedHostTopoHookTrustMutation(hostId, mutation, options)
        if (hasDesktopRepoWithSameId) {
          return serverClear
        }
        const desktopClear = persistLocalHookTrustMutation(set, mutation, {
          silent: options?.silent,
          force: true
        })
        return Promise.all([serverClear, desktopClear ?? Promise.resolve({})]).then(
          ([serverResult, desktopResult]) =>
            serverResult !== null && desktopResult !== null ? serverResult : null
        )
      }
      return persistLocalHookTrustMutation(set, mutation, options)
    }
  }
}
