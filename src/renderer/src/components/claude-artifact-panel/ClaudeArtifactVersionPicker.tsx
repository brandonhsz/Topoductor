import type { ClaudeArtifactVersion } from '../../../../shared/artifacts/claude-artifacts'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import { uiDateTimeFormat } from '@/i18n/ui-intl-formatters'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { claudeArtifactVersionLabel } from './claude-artifact-presentation'

const LATEST = 'latest'
const PUBLISHED_AT_FORMAT: Intl.DateTimeFormatOptions = { dateStyle: 'medium', timeStyle: 'short' }

export type ClaudeArtifactVersionOption = { value: string; label: string; publishedAt?: string }

/** Following the newest first, then every kept version, newest first. */
export function claudeArtifactVersionOptions(
  versions: readonly ClaudeArtifactVersion[],
  t: Translate
): ClaudeArtifactVersionOption[] {
  const labelOf = (version: ClaudeArtifactVersion, index: number): string =>
    claudeArtifactVersionLabel(version.versionNumber, versions.length - index, t) ??
    version.versionId
  const newest = versions[0]
  return [
    ...(newest
      ? [
          {
            value: LATEST,
            label: t('auto.components.claudeArtifacts.versions.latest', 'Latest ({{version}})', {
              version: labelOf(newest, 0)
            })
          }
        ]
      : []),
    ...versions.map((version, index) => ({
      value: version.versionId,
      label: labelOf(version, index),
      publishedAt: version.publishedAt
    }))
  ]
}

function publishedAtText(value: string | undefined): string | null {
  const time = value ? Date.parse(value) : Number.NaN
  return Number.isNaN(time) ? null : uiDateTimeFormat(PUBLISHED_AT_FORMAT).format(time)
}

export function ClaudeArtifactVersionPicker({
  versions,
  versionId,
  onSelect
}: {
  versions: readonly ClaudeArtifactVersion[]
  /** Null follows the newest. */
  versionId: string | null
  onSelect: (versionId: string | null) => void
}): React.JSX.Element | null {
  const t = useTranslate()
  if (versions.length < 2) {
    return null
  }
  const options = claudeArtifactVersionOptions(versions, t)
  const value = versionId && versions.some((v) => v.versionId === versionId) ? versionId : LATEST
  return (
    <Select value={value} onValueChange={(next) => onSelect(next === LATEST ? null : next)}>
      <SelectTrigger
        size="sm"
        density="compact"
        className="h-7 min-w-0 shrink-0"
        aria-label={t('auto.components.claudeArtifacts.versions.label', 'Version')}
      >
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {options.map((option) => {
          const when = publishedAtText(option.publishedAt)
          return (
            <SelectItem key={option.value} value={option.value}>
              {option.label}
              {when ? <span className="text-muted-foreground"> · {when}</span> : null}
            </SelectItem>
          )
        })}
      </SelectContent>
    </Select>
  )
}
