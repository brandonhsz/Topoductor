import type React from 'react'
import { GitCompareArrows, TriangleAlert } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { STATUS_COLORS } from '@/lib/source-control/paths/git-path-decoration'
import { STATUS_LABELS } from '../../../../../shared/git/status/git-status-labels'
import { DiffLineCounts } from '../source-control/listing/diff-line-counts'
import type { SummaryChanges, SummaryFile } from './workspace-summary-model'
import { SummaryMoreLink, SummaryNotice, SummarySection } from './summary-section'

export const WORKSPACE_SUMMARY_FILE_LIMIT = 8

function FileRow({
  file,
  onOpen
}: {
  file: SummaryFile
  onOpen: (file: SummaryFile) => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <button
      type="button"
      onClick={() => onOpen(file)}
      title={file.path}
      className="flex h-7 w-full min-w-0 cursor-pointer items-center gap-2 rounded-md px-1 text-left text-xs transition-colors outline-none hover:bg-sidebar-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
    >
      {file.conflicted ? (
        <TriangleAlert
          className="size-3.5 shrink-0 text-destructive"
          aria-label={t('workspaceSummary.changes.conflict', 'Conflict')}
        />
      ) : (
        <span
          className="w-3.5 shrink-0 text-center font-mono text-2xs font-semibold"
          style={{ color: STATUS_COLORS[file.status] }}
        >
          {STATUS_LABELS[file.status]}
        </span>
      )}
      {/* The directory gives way first so the file name stays readable. */}
      <span className="flex min-w-0 flex-1">
        {file.dir ? (
          <span className="min-w-0 truncate text-muted-foreground">{file.dir}</span>
        ) : null}
        <span className="max-w-full shrink-0 truncate text-foreground">{file.name}</span>
      </span>
      <span className="font-mono">
        <DiffLineCounts added={file.added ?? undefined} removed={file.removed ?? undefined} />
      </span>
    </button>
  )
}

export function SummaryChangesSection({
  changes,
  onOpenFile,
  onShowSourceControl
}: {
  changes: SummaryChanges
  onOpenFile: (file: SummaryFile) => void
  onShowSourceControl: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const openSourceControl = {
    label: t('workspaceSummary.openSourceControl', 'Open Source Control'),
    icon: <GitCompareArrows />,
    onClick: onShowSourceControl
  }
  const meta =
    changes.kind === 'files'
      ? t('workspaceSummary.changes.count', '{{count}} files', {
          count: changes.total,
          defaultValue_one: '{{count}} file'
        })
      : null
  return (
    <SummarySection
      title={t('workspaceSummary.changes.title', 'Changes')}
      meta={meta}
      testId="workspace-summary-changes"
    >
      {changes.kind === 'files' && (
        <div className="-mx-1 flex flex-col">
          {changes.files.slice(0, WORKSPACE_SUMMARY_FILE_LIMIT).map((file) => (
            <FileRow key={file.path} file={file} onOpen={onOpenFile} />
          ))}
        </div>
      )}
      {changes.kind === 'files' && changes.total > WORKSPACE_SUMMARY_FILE_LIMIT && (
        <SummaryMoreLink
          label={t('workspaceSummary.changes.more', 'Show all {{count}} changes', {
            count: changes.total
          })}
          onClick={onShowSourceControl}
        />
      )}
      {changes.kind === 'clean' && (
        <SummaryNotice>
          {t('workspaceSummary.changes.clean', 'No uncommitted changes.')}
        </SummaryNotice>
      )}
      {changes.kind === 'huge' && (
        <SummaryNotice action={openSourceControl}>
          {t(
            'workspaceSummary.changes.huge',
            'More than {{count}} changed files; too many to list here.',
            { count: changes.limit }
          )}
        </SummaryNotice>
      )}
      {changes.kind === 'error' && (
        <SummaryNotice tone="error" action={openSourceControl}>
          {t('workspaceSummary.changes.error', "Couldn't read Git status: {{message}}", {
            message: changes.message
          })}
        </SummaryNotice>
      )}
      {changes.kind === 'unread' && (
        <SummaryNotice action={openSourceControl}>
          {t('workspaceSummary.changes.unread', 'Changes have not been read yet.')}
        </SummaryNotice>
      )}
    </SummarySection>
  )
}
