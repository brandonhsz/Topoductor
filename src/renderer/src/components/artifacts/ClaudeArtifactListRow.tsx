import { Badge } from '@/components/ui/badge'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import {
  CLAUDE_ARTIFACT_KIND_ICON,
  claudeArtifactKindLabel,
  claudeArtifactRecordKind
} from '../claude-artifact-panel/claude-artifact-presentation'
import { formatArtifactUpdatedCompact } from './artifact-display-labels'
import { ArtifactRowCell, ArtifactRowFrame, artifactLinkRowActions } from './ArtifactRowFrame'
import {
  claudeArtifactCatalogTitle,
  claudeArtifactCopyStateLabel,
  openClaudeArtifactCatalogEntry,
  type ClaudeArtifactCatalogEntry
} from './claude-artifact-catalog'

/** A Claude artifact in the catalog: no public share, expiry or bulk selection, only where it came from. */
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
      deleting={deleting}
      isSelected={false}
      highlighted={false}
      showDivider={showDivider}
      onRowClick={() => openClaudeArtifactCatalogEntry(entry)}
    >
      {() => (
        <>
          <div className="flex min-w-0 items-center gap-2">
            <KindIcon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
            <span className="flex min-w-0 flex-col">
              <span className="flex min-w-0 items-center gap-1.5">
                <Badge variant="tag" className="shrink-0">
                  {t('auto.components.artifacts.claude.sourceBadge', 'Claude')}
                </Badge>
                {/* The keyboard path to open the row: Enter/Space click it and the click reaches the row. */}
                <button
                  type="button"
                  className="min-w-0 scroll-mt-12 truncate rounded-sm text-left font-medium outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
                  title={title}
                >
                  {title}
                </button>
              </span>
              {originLabel ? (
                <span
                  className="min-w-0 truncate text-xs text-muted-foreground"
                  title={originLabel}
                >
                  {originLabel}
                </span>
              ) : null}
            </span>
          </div>
          <ArtifactRowCell label={typeLabel} wideOnly />
          <ArtifactRowCell label={copyLabel} wideOnly />
          <ArtifactRowCell label={updatedLabel} />
          {/* Claude artifacts have no expiry. */}
          <ArtifactRowCell label="" wideOnly />
        </>
      )}
    </ArtifactRowFrame>
  )
}
