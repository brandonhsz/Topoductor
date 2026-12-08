import { useEffect, useState, type Dispatch, type SetStateAction } from 'react'
import { toast } from 'sonner'
import type {
  ArtifactCloudOperation,
  ArtifactListItem
} from '../../../../shared/artifacts/artifacts'
import type { ClaudeArtifactOperation } from '../../../../shared/artifacts/claude-artifacts'
import { useConfirmationDialog } from '@/components/confirmation-dialog-context'
import { persistConfirmationSkipPreference } from '@/components/confirmation-skip-preference'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import { useAppStore } from '@/store'
import { useTranslate } from '@/i18n/use-translate'
import { ArtifactCollection } from './ArtifactCollection'
import { ArtifactDetailDrawer } from './ArtifactDetailDrawer'
import { ArtifactsPageSkeleton } from './ArtifactsPageSkeleton'
import {
  ArtifactsPageAuthState,
  ArtifactsPageEmptyState,
  ArtifactsPageErrorBanner
} from './ArtifactsPageStates'
import { artifactAccountIdentity, useArtifactPagination } from './useArtifactPagination'
import {
  claudeArtifactCatalogKey,
  claudeArtifactCatalogTitle,
  type ClaudeArtifactCatalogEntry
} from './claude-artifact-catalog'
import { useClaudeArtifactCatalog } from './use-claude-artifact-catalog'

const LOCAL_RUNTIME = { kind: 'local' } as const

// Module scope: React Compiler bails out on try/finally inside a component.
async function deleteClaudeArtifactOnHost(
  entry: ClaudeArtifactCatalogEntry,
  handlers: {
    setDeletingKey: Dispatch<SetStateAction<string | null>>
    onDeleted: () => void
    onFailed: () => void
  }
): Promise<void> {
  const key = claudeArtifactCatalogKey(entry)
  handlers.setDeletingKey(key)
  try {
    await callRuntimeRpc<ClaudeArtifactOperation<void>>(
      entry.target,
      'artifacts.claude.delete',
      { id: entry.record.id },
      {}
    )
    // 'not-found' means another client removed it already.
    handlers.onDeleted()
  } catch (deleteError) {
    console.error('Failed to delete Claude artifact:', deleteError)
    handlers.onFailed()
  } finally {
    handlers.setDeletingKey((current) => (current === key ? null : current))
  }
}

export default function ArtifactsPage(): React.JSX.Element {
  const t = useTranslate()
  const closePage = useAppStore((state) => state.closeArtifactsPage)
  const authStatus = useAppStore((state) => state.topoProfileAuthStatus)
  const refreshAuth = useAppStore((state) => state.refreshCurrentTopoProfileAuth)
  const openSettingsPage = useAppStore((state) => state.openSettingsPage)
  const openSettingsTarget = useAppStore((state) => state.openSettingsTarget)
  const settings = useAppStore((state) => state.settings)
  const updateSettings = useAppStore((state) => state.updateSettings)
  const confirm = useConfirmationDialog()
  // Claim publishing is blocked only after settings load; sharing requires explicit capability opt-in.
  const publishingBlocked = settings ? settings.artifactSharingEnabled !== true : false
  const [deleting, setDeleting] = useState<{ identity: string; slug: string } | null>(null)
  const [selectedSlug, setSelectedSlug] = useState<string | null>(null)
  const signedIn = authStatus?.state === 'connected'
  const needsReconnect = authStatus?.state === 'reconnect-required'
  const openAccountSettings = (): void => {
    openSettingsTarget({ pane: 'topo-account', repoId: null })
    openSettingsPage()
  }
  const {
    accountIdentity,
    artifacts,
    error,
    loading,
    loadingMore,
    nextCursor,
    loadArtifacts,
    loadMoreArtifacts,
    removeArtifact,
    setError
  } = useArtifactPagination(authStatus, refreshAuth)
  const deletingId = deleting?.identity === accountIdentity ? deleting.slug : null
  const claudeCatalog = useClaudeArtifactCatalog()
  const [deletingClaudeKey, setDeletingClaudeKey] = useState<string | null>(null)
  // Claude artifacts need no Topo account, so they keep the catalog open without one.
  const hasClaude = claudeCatalog.entries.length > 0 || claudeCatalog.hasMore
  const topoHasMore = signedIn && Boolean(nextCursor)
  const selectedArtifact =
    selectedSlug === null
      ? null
      : (artifacts.find(({ artifact }) => artifact.slug === selectedSlug) ?? null)

  if (selectedSlug !== null && selectedArtifact === null) {
    // Drop a vanished selection during render so a later reload cannot reopen it.
    setSelectedSlug(null)
  }

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent): void {
      if (event.key !== 'Escape' || event.defaultPrevented) {
        return
      }
      const target = event.target
      if (!(target instanceof HTMLElement)) {
        return
      }
      if (target.dataset.escapeClearsValue === 'true') {
        return
      }
      if (
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        target instanceof HTMLSelectElement ||
        target.isContentEditable
      ) {
        event.preventDefault()
        target.blur()
        return
      }
      if (selectedSlug) {
        event.preventDefault()
        setSelectedSlug(null)
        return
      }
      event.preventDefault()
      closePage()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [closePage, selectedSlug])

  const deleteArtifact = async (item: ArtifactListItem): Promise<void> => {
    const name = item.artifact.title || item.artifact.originalFileName || item.artifact.slug
    if (!settings?.skipDeleteArtifactConfirm) {
      const accepted = await confirm({
        title: t('auto.components.artifacts.ArtifactsPage.deleteTitle', 'Delete artifact?'),
        description: t(
          'auto.components.artifacts.ArtifactsPage.deleteDescription',
          '“{{name}}” will no longer be available at its public link.',
          { name }
        ),
        confirmLabel: t('auto.components.artifacts.ArtifactsPage.delete', 'Delete'),
        confirmVariant: 'destructive',
        dontAskAgain: {
          onConfirmed: () =>
            persistConfirmationSkipPreference({
              updates: { skipDeleteArtifactConfirm: true },
              settingsSectionId: 'general-skip-delete-artifact-confirm',
              updateSettings,
              openSettingsPage,
              openSettingsTarget
            })
        }
      })
      if (!accepted) {
        return
      }
    }
    const requestedIdentity = accountIdentity
    if (!requestedIdentity) {
      return
    }
    const requestedAccountIsCurrent = (): boolean =>
      artifactAccountIdentity(useAppStore.getState().topoProfileAuthStatus) === requestedIdentity
    if (!requestedAccountIsCurrent()) {
      return
    }
    setDeleting({ identity: requestedIdentity, slug: item.artifact.slug })
    try {
      const result = await callRuntimeRpc<ArtifactCloudOperation<void>>(
        LOCAL_RUNTIME,
        'artifacts.delete',
        { id: item.artifact.slug }
      )
      if (!requestedAccountIsCurrent()) {
        return
      }
      if (result.status !== 'ok') {
        await refreshAuth()
        throw new Error(result.status)
      }
      removeArtifact(requestedIdentity, item.artifact.slug)
    } catch (deleteError) {
      console.error('Failed to delete artifact:', deleteError)
      if (requestedAccountIsCurrent()) {
        setError(
          t(
            'auto.components.artifacts.ArtifactsPage.deleteFailed',
            'Could not delete the artifact.'
          )
        )
      }
    } finally {
      setDeleting((current) =>
        current?.identity === requestedIdentity && current.slug === item.artifact.slug
          ? null
          : current
      )
    }
  }

  const deleteClaudeArtifact = async (entry: ClaudeArtifactCatalogEntry): Promise<void> => {
    const accepted = await confirm({
      title: t('auto.components.artifacts.ArtifactsPage.deleteTitle', 'Delete artifact?'),
      description: t(
        'auto.components.artifacts.ArtifactsPage.deleteClaudeDescription',
        '“{{name}}” and its copies in Topo will be removed from this list. It stays on claude.ai.',
        { name: claudeArtifactCatalogTitle(entry.record, t) }
      ),
      confirmLabel: t('auto.components.artifacts.ArtifactsPage.delete', 'Delete'),
      confirmVariant: 'destructive'
    })
    if (!accepted) {
      return
    }
    await deleteClaudeArtifactOnHost(entry, {
      setDeletingKey: setDeletingClaudeKey,
      onDeleted: () => claudeCatalog.remove(entry),
      onFailed: () =>
        toast.error(
          t(
            'auto.components.artifacts.ArtifactsPage.deleteFailed',
            'Could not delete the artifact.'
          )
        )
    })
  }

  return (
    <main className="relative flex h-full min-h-0 flex-1 flex-col bg-background pt-5 text-foreground md:pt-6">
      <header
        className="flex shrink-0 items-center px-3 pb-3 md:px-5"
        // Why: no stacked center titlebar on this page; keep the title clear of Windows/Linux window controls.
        style={
          {
            paddingRight: 'max(0.75rem, var(--window-controls-width, 0px))'
          } as React.CSSProperties
        }
      >
        <h1 className="truncate text-base font-semibold leading-8">
          {t('auto.components.artifacts.ArtifactsPage.title', 'Artifacts')}
        </h1>
      </header>

      {error ? (
        <ArtifactsPageErrorBanner
          error={error}
          loading={loading}
          onRetry={() => void loadArtifacts()}
        />
      ) : null}
      {!signedIn && !hasClaude ? (
        <ArtifactsPageAuthState
          needsReconnect={needsReconnect}
          configured={authStatus?.configured === true}
          onOpenAccountSettings={openAccountSettings}
        />
      ) : loading && artifacts.length === 0 && !hasClaude ? (
        <ArtifactsPageSkeleton />
      ) : artifacts.length === 0 && !hasClaude ? (
        <ArtifactsPageEmptyState
          hasMore={Boolean(nextCursor)}
          loadingMore={loadingMore}
          publishingBlocked={publishingBlocked}
          onLoadMore={() => void loadMoreArtifacts()}
          onOpenArtifactsSettings={() => {
            openSettingsTarget({ pane: 'artifacts', repoId: null })
            openSettingsPage()
          }}
        />
      ) : (
        <ArtifactCollection
          artifacts={signedIn ? artifacts : []}
          deletingId={deletingId}
          selectedSlug={selectedSlug}
          selectArtifact={setSelectedSlug}
          deleteArtifact={(target) => void deleteArtifact(target)}
          hasMore={topoHasMore || claudeCatalog.hasMore}
          loadingMore={loadingMore || claudeCatalog.loadingMore}
          loadMore={() => {
            if (topoHasMore) {
              void loadMoreArtifacts()
            }
            if (claudeCatalog.hasMore) {
              void claudeCatalog.loadMore()
            }
          }}
          onRefresh={() => {
            if (signedIn) {
              void loadArtifacts()
            }
            void claudeCatalog.reload()
          }}
          isRefreshing={loading || claudeCatalog.loading}
          claude={{
            entries: claudeCatalog.entries,
            deletingKey: deletingClaudeKey,
            deleteClaudeArtifact: (entry) => void deleteClaudeArtifact(entry)
          }}
        />
      )}

      <ArtifactDetailDrawer
        item={selectedArtifact}
        deleting={deletingId === selectedArtifact?.artifact.slug}
        onClose={() => setSelectedSlug(null)}
        onDelete={(target) => void deleteArtifact(target)}
      />
    </main>
  )
}
