import { useMemo } from 'react'
import type { ArtifactListItem } from '../../../../shared/artifacts/artifacts'
import type {
  ClaudeArtifactOrigin,
  ClaudeArtifactRecord
} from '../../../../shared/artifacts/claude-artifacts'
import type { RuntimeClientTarget } from '../../../../shared/runtime-client-target'
import { resolveTerminalTabTitle } from '../../../../shared/tab-title-resolution'
import { parsePaneKey } from '../../../../shared/workspace-layout/stable-pane-id'
import { parseWorkspaceKey } from '../../../../shared/workspace-scope'
import { selectFolderWorkspaces } from '@/store/workspaces/catalog/workspace-record-fields'
import type { Translate } from '@/i18n/use-translate'
import { findWorktreeById } from '@/store/github/refresh/worktree-refresh'
import { useAppStore } from '@/store'
import type { AppState } from '@/store/types'
import { claudeArtifactTargetKey } from '../claude-artifact-panel/claude-artifact-changes'
import {
  claudeArtifactFallbackTitle,
  claudeArtifactKindLabel,
  claudeArtifactRecordKind
} from '../claude-artifact-panel/claude-artifact-presentation'
import { activeArtifactListSearchQuery, artifactSearchHaystack } from './artifact-list-search'

/** A Claude record and the host that holds it. */
export type ClaudeArtifactCatalogEntry = {
  record: ClaudeArtifactRecord
  target: RuntimeClientTarget
}

export type ArtifactCatalogSource = 'all' | 'topo' | 'claude'

export type ArtifactCatalogRow =
  | { source: 'topo'; key: string; item: ArtifactListItem }
  | {
      source: 'claude'
      key: string
      entry: ClaudeArtifactCatalogEntry
      /** Workspace and conversation it came from, as this window names them. */
      originLabel: string | null
    }

export function claudeArtifactCatalogKey(entry: ClaudeArtifactCatalogEntry): string {
  return `claude:${claudeArtifactTargetKey(entry.target)}:${entry.record.id}`
}

export function claudeArtifactCatalogTitle(record: ClaudeArtifactRecord, t: Translate): string {
  return record.title ?? claudeArtifactFallbackTitle(t)
}

function workspaceName(state: AppState, worktreeId: string): string | null {
  const scope = parseWorkspaceKey(worktreeId)
  if (scope?.type === 'folder') {
    return (
      selectFolderWorkspaces(state)?.find((workspace) => workspace.id === scope.folderWorkspaceId)
        ?.name ?? null
    )
  }
  return findWorktreeById(state, worktreeId)?.displayName ?? null
}

function conversationName(state: AppState, origin: ClaudeArtifactOrigin): string | null {
  const tabId = origin.paneKey ? parsePaneKey(origin.paneKey)?.tabId : null
  if (!tabId || !origin.worktreeId) {
    return null
  }
  const tab = state.tabsByWorktree?.[origin.worktreeId]?.find((candidate) => candidate.id === tabId)
  if (!tab) {
    return null
  }
  return (
    resolveTerminalTabTitle(tab, state.settings?.tabAutoGenerateTitle === true, tab.title) || null
  )
}

/** "workspace · conversation", or whichever of the two this window still knows. */
export function claudeArtifactOriginLabel(
  state: AppState,
  origin: ClaudeArtifactOrigin
): string | null {
  const names = [
    origin.worktreeId ? workspaceName(state, origin.worktreeId) : null,
    conversationName(state, origin)
  ].filter((name): name is string => Boolean(name))
  return names.length > 0 ? names.join(' · ') : null
}

/** Origin labels for each entry; a flat string list so the store subscription compares shallowly. */
export function useClaudeArtifactOriginLabels(
  entries: readonly ClaudeArtifactCatalogEntry[]
): readonly (string | null)[] {
  const joined = useAppStore((state) =>
    entries.map((entry) => claudeArtifactOriginLabel(state, entry.record.origin) ?? '').join('\0')
  )
  const empty = entries.length === 0
  return useMemo(
    () => (empty ? [] : joined.split('\0').map((label) => label || null)),
    [empty, joined]
  )
}

/** Interleaves both lists by update time; each keeps its own order, so a lone list is untouched. */
export function mergeArtifactCatalogRows(
  topo: readonly ArtifactListItem[],
  claude: readonly ClaudeArtifactCatalogEntry[],
  originLabels: readonly (string | null)[]
): ArtifactCatalogRow[] {
  const rows: ArtifactCatalogRow[] = []
  let topoIndex = 0
  let claudeIndex = 0
  while (topoIndex < topo.length || claudeIndex < claude.length) {
    const item = topo[topoIndex]
    const entry = claude[claudeIndex]
    const takeClaude =
      entry !== undefined &&
      (item === undefined ||
        Date.parse(entry.record.updatedAt) > Date.parse(item.artifact.updatedAt))
    if (takeClaude) {
      rows.push({
        source: 'claude',
        key: claudeArtifactCatalogKey(entry),
        entry,
        originLabel: originLabels[claudeIndex] ?? null
      })
      claudeIndex += 1
    } else {
      rows.push({ source: 'topo', key: item!.artifact.slug, item: item! })
      topoIndex += 1
    }
  }
  return rows
}

function claudeSearchHaystack(
  row: Extract<ArtifactCatalogRow, { source: 'claude' }>,
  t: Translate
): string {
  const { record } = row.entry
  return [
    claudeArtifactCatalogTitle(record, t),
    record.id,
    record.artifactUrl,
    claudeArtifactKindLabel(claudeArtifactRecordKind(record), t),
    'claude',
    row.originLabel
  ]
    .filter((value): value is string => Boolean(value))
    .join('\n')
    .toLowerCase()
}

export function filterArtifactCatalogRows(
  rows: readonly ArtifactCatalogRow[],
  source: ArtifactCatalogSource,
  query: string,
  t: Translate
): readonly ArtifactCatalogRow[] {
  const activeQuery = activeArtifactListSearchQuery(query)
  if (source === 'all' && activeQuery === null) {
    return rows
  }
  return rows.filter((row) => {
    if (source !== 'all' && row.source !== source) {
      return false
    }
    if (activeQuery === null) {
      return true
    }
    const haystack =
      row.source === 'topo' ? artifactSearchHaystack(row.item, t) : claudeSearchHaystack(row, t)
    return haystack.includes(activeQuery)
  })
}

export function openClaudeArtifactCatalogEntry({
  record,
  target
}: ClaudeArtifactCatalogEntry): void {
  // No chat tab here, so the panel covers the app.
  useAppStore.getState().openClaudeArtifactPanel(record.id, null, {
    target,
    hostKey: null,
    worktreeId: record.origin.worktreeId,
    artifact: {
      artifactUrl: record.artifactUrl,
      title: record.title,
      kind: claudeArtifactRecordKind(record),
      renderMode: record.renderMode
    }
  })
}

export function claudeArtifactCopyStateLabel(record: ClaudeArtifactRecord, t: Translate): string {
  const snapshot = record.versions[0]?.snapshot
  if (record.renderMode === 'claude-viewer' || !snapshot || snapshot.status === 'not-applicable') {
    return t('auto.components.artifacts.claude.copyState.claudeOnly', 'On claude.ai')
  }
  switch (snapshot.status) {
    case 'captured':
      return t('auto.components.artifacts.claude.copyState.copied', 'Copied to Topo')
    case 'pending':
      return t('auto.components.artifacts.claude.copyState.copying', 'Copying…')
    case 'missing':
      return snapshot.reason === 'too-large'
        ? t('auto.components.artifacts.claude.copyState.tooLarge', 'Too large to copy')
        : t('auto.components.artifacts.claude.copyState.noCopy', 'No copy')
  }
}
