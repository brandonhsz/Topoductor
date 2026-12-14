import { useState, type Dispatch, type SetStateAction } from 'react'
import { toast } from 'sonner'
import type { ClaudeArtifactOperation } from '../../../../shared/artifacts/claude-artifacts'
import { useConfirmationDialog } from '@/components/dismiss/confirmation/confirmation-dialog-context'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import { useTranslate } from '@/i18n/use-translate'
import {
  claudeArtifactCatalogKey,
  claudeArtifactCatalogTitle,
  type ClaudeArtifactCatalogEntry
} from './claude-artifact-catalog'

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

/** Removes a Claude artifact from Topo's list after a confirm; it stays on claude.ai. */
export function useClaudeArtifactDeletion(remove: (entry: ClaudeArtifactCatalogEntry) => void): {
  deletingKey: string | null
  deleteClaudeArtifact: (entry: ClaudeArtifactCatalogEntry) => void
} {
  const t = useTranslate()
  const confirm = useConfirmationDialog()
  const [deletingKey, setDeletingKey] = useState<string | null>(null)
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
      setDeletingKey,
      onDeleted: () => remove(entry),
      onFailed: () =>
        toast.error(
          t(
            'auto.components.artifacts.ArtifactsPage.deleteFailed',
            'Could not delete the artifact.'
          )
        )
    })
  }
  return { deletingKey, deleteClaudeArtifact: (entry) => void deleteClaudeArtifact(entry) }
}
