import { Badge } from '@/components/ui/badge'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import {
  CLAUDE_ARTIFACT_KIND_ICON,
  claudeArtifactKindLabel,
  claudeArtifactRecordKind
} from '../claude-artifact-panel/claude-artifact-presentation'
import { formatArtifactUpdatedCompact } from './artifact-display-labels'
import { ArtifactRowFrame, artifactLinkRowActions } from './ArtifactListRow'
import {
  claudeArtifactCatalogTitle,
  claudeArtifactCopyStateLabel,
  openClaudeArtifactCatalogEntry,
  type ClaudeArtifactCatalogEntry
} from './claude-artifact-catalog'

/** A Claude artifact in the catalog: no public share or expiry, only where it came from. */
export function ClaudeArtifactListRow({
  entry,
  originLabel,
  deleting,
  showDivider,
  deleteClaudeArtifact
}: {
  entry: ClaudeArtifactCatalogEntry
  originLabel: string | null
  deleting: boolean
  showDivider: boolean
  deleteClaudeArtifact: (entry: ClaudeArtifactCatalogEntry) => void
}): React.JSX.Element {
  const t = useTranslate()
  const intlLocale = useIntlLocale()
  const { record } = entry
  const title = claudeArtifactCatalogTitle(record, t)
  const kind = claudeArtifactRecordKind(record)
  const KindIcon = CLAUDE_ARTIFACT_KIND_ICON[kind]
  const typeLabel = claudeArtifactKindLabel(kind, t)
  const copyLabel = claudeArtifactCopyStateLabel(record, t)
  const updatedLabel = formatArtifactUpdatedCompact(record.updatedAt, t, intlLocale)
  const actions = artifactLinkRowActions(
    record.artifactUrl,
    deleting,
    () => deleteClaudeArtifact(entry),
    t
  )

  return (
    <ArtifactRowFrame
      actions={actions}
      isSelected={false}
      showDivider={showDivider}
      onActivate={() => openClaudeArtifactCatalogEntry(entry)}
    >
      <span className="flex min-w-0 flex-col">
        <span className="flex min-w-0 items-center gap-1.5">
          <Badge variant="tag" className="shrink-0">
            {t('auto.components.artifacts.claude.sourceBadge', 'Claude')}
          </Badge>
          <span className="min-w-0 truncate font-medium" title={title}>
            {title}
          </span>
        </span>
        {originLabel ? (
          <span className="min-w-0 truncate text-xs text-muted-foreground" title={originLabel}>
            {originLabel}
          </span>
        ) : null}
      </span>
      <span className="flex min-w-0 items-center gap-1 text-muted-foreground" title={typeLabel}>
        <KindIcon aria-hidden className="size-3.5 shrink-0" />
        <span className="truncate">{typeLabel}</span>
      </span>
      <span className="min-w-0 truncate text-muted-foreground" title={copyLabel}>
        {copyLabel}
      </span>
      <span className="min-w-0 truncate text-muted-foreground" title={updatedLabel}>
        {updatedLabel}
      </span>
      {/* Claude artifacts have no expiry. */}
      <span />
    </ArtifactRowFrame>
  )
}
