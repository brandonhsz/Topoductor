import { FileText, Globe, type LucideIcon, Palette, Presentation, Sparkles } from 'lucide-react'
import type { ClaudeArtifactRecord } from '../../../../shared/artifacts/claude-artifacts'
import type { NativeChatClaudeArtifactKind } from '../../../../shared/native-chat/tools/native-chat-claude-artifacts'
import type { Translate } from '@/i18n/use-translate'

export const CLAUDE_ARTIFACT_KIND_ICON: Record<NativeChatClaudeArtifactKind, LucideIcon> = {
  page: Globe,
  design: Palette,
  deck: Presentation,
  document: FileText,
  artifact: Sparkles
}

export function claudeArtifactKindLabel(kind: NativeChatClaudeArtifactKind, t: Translate): string {
  switch (kind) {
    case 'page':
      return t('auto.components.claudeArtifacts.kind.page', 'Page')
    case 'design':
      return t('auto.components.claudeArtifacts.kind.design', 'Design')
    case 'deck':
      return t('auto.components.claudeArtifacts.kind.deck', 'Deck')
    case 'document':
      return t('auto.components.claudeArtifacts.kind.document', 'Document')
    case 'artifact':
      return t('auto.components.claudeArtifacts.kind.artifact', 'Artifact')
  }
}

/** A record read without the transcript (the catalog, a terminal notice) still gets a kind. */
export function claudeArtifactRecordKind(
  record: ClaudeArtifactRecord
): NativeChatClaudeArtifactKind {
  if (record.typeUrl) {
    return 'artifact'
  }
  return record.renderMode === 'topo-copy' ? 'page' : 'artifact'
}

/** `v3`, or the position in the host's list when Claude gave no number. */
export function claudeArtifactVersionLabel(
  versionNumber: number | null,
  fallbackIndex: number | null,
  t: Translate
): string | null {
  const value = versionNumber ?? fallbackIndex
  return value === null
    ? null
    : t('auto.components.claudeArtifacts.versionLabel', 'v{{value}}', { value })
}

export function claudeArtifactFallbackTitle(t: Translate): string {
  return t('auto.components.claudeArtifacts.untitled', 'Untitled artifact')
}
