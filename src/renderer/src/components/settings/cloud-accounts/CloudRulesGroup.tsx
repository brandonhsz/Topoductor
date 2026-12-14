import { useState } from 'react'
import { Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { useTranslate } from '@/i18n/use-translate'
import {
  CLOUD_RULE_KINDS,
  isCloudRuleKind,
  type CloudProfileView,
  type CloudRuleKind,
  type CloudRuleView
} from '../../../../../shared/cloud-accounts/cloud-account-types'
import { SettingsGroup } from '../section-layout/SettingsGroup'
import { cloudRuleKindLabel, cloudRulePatternPlaceholder } from './cloud-account-copy'

const GRID = 'grid grid-cols-[9rem_minmax(0,1fr)_8rem_5.5rem_1.5rem] items-center gap-x-3'

export type CloudRulesGroupProps = {
  rules: CloudRuleView[]
  profiles: CloudProfileView[]
  unmatchedProjectCount: number
  busy: boolean
  onAddRule: (rule: { kind: CloudRuleKind; pattern: string; profileId: string }) => Promise<boolean>
  onRemoveRule: (rule: CloudRuleView) => void
}

/** When to use which profile; the most specific match wins and a pinned project skips them. */
export function CloudRulesGroup({
  rules,
  profiles,
  unmatchedProjectCount,
  busy,
  onAddRule,
  onRemoveRule
}: CloudRulesGroupProps): React.JSX.Element {
  const t = useTranslate()
  const [kind, setKind] = useState<CloudRuleKind>('folder')
  const [pattern, setPattern] = useState('')
  const [profileId, setProfileId] = useState('')
  const pickedProfile = profiles.some((profile) => profile.id === profileId)
    ? profileId
    : (profiles.find((profile) => !profile.isDefault) ?? profiles[0])?.id
  const defaultProfile = profiles.find((profile) => profile.isDefault)
  const nameOf = (id: string): string => profiles.find((profile) => profile.id === id)?.name ?? ''
  const projects = (count: number): string =>
    t('settings.cloudAccounts.rules.projectCount', '{{count}} projects', {
      count,
      defaultValue_one: '{{count}} project'
    })

  const submit = async (): Promise<void> => {
    if (!pattern.trim() || !pickedProfile) {
      return
    }
    if (await onAddRule({ kind, pattern: pattern.trim(), profileId: pickedProfile })) {
      setPattern('')
    }
  }

  return (
    <SettingsGroup
      title={t('settings.cloudAccounts.rules.title', 'Automatic rules')}
      description={t(
        'settings.cloudAccounts.rules.description',
        'The most specific rule wins. A project can pin its own profile and skip these rules.'
      )}
    >
      <div
        data-settings-row=""
        className={`${GRID} py-2 text-xs font-medium text-muted-foreground`}
      >
        <span>{t('settings.cloudAccounts.rules.when', 'When')}</span>
        <span>{t('settings.cloudAccounts.rules.match', 'Matches')}</span>
        <span>{t('settings.cloudAccounts.rules.profile', 'Profile')}</span>
        <span>{t('settings.cloudAccounts.rules.projects', 'Projects')}</span>
        <span />
      </div>
      {rules.map((rule) => (
        <div key={rule.id} data-settings-row="" className={`${GRID} py-2 text-sm`}>
          <span className="truncate">{cloudRuleKindLabel(rule.kind, t)}</span>
          <code className="truncate font-mono text-xs">{rule.pattern}</code>
          <span className="truncate font-medium">{nameOf(rule.profileId)}</span>
          <span className="text-xs text-muted-foreground">{projects(rule.projectCount)}</span>
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            disabled={busy}
            aria-label={t('settings.cloudAccounts.rules.remove', 'Remove rule {{pattern}}', {
              pattern: rule.pattern
            })}
            onClick={() => onRemoveRule(rule)}
          >
            <Trash2 className="size-3.5" />
          </Button>
        </div>
      ))}
      <div data-settings-row="" className={`${GRID} py-2 text-sm text-muted-foreground`}>
        <span>{t('settings.cloudAccounts.rules.anyOther', 'Anything else')}</span>
        <code className="font-mono text-xs">*</code>
        <span className="truncate font-medium text-foreground">
          {defaultProfile?.name ?? t('settings.cloudAccounts.rules.noDefault', 'None')}
        </span>
        <span className="text-xs">{projects(unmatchedProjectCount)}</span>
        <span />
      </div>
      <div data-settings-row="" className="flex flex-wrap items-center gap-2 py-2.5">
        <Select
          value={kind}
          onValueChange={(next) => {
            if (isCloudRuleKind(next)) {
              setKind(next)
            }
          }}
        >
          <SelectTrigger
            size="sm"
            className="w-40"
            aria-label={t('settings.cloudAccounts.rules.when', 'When')}
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {CLOUD_RULE_KINDS.map((entry) => (
              <SelectItem key={entry} value={entry}>
                {cloudRuleKindLabel(entry, t)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Input
          variant="code"
          className="h-7 min-w-40 flex-1"
          value={pattern}
          placeholder={cloudRulePatternPlaceholder(kind)}
          aria-label={t('settings.cloudAccounts.rules.match', 'Matches')}
          onChange={(event) => setPattern(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
              event.preventDefault()
              void submit()
            }
          }}
        />
        <Select value={pickedProfile ?? ''} onValueChange={setProfileId}>
          <SelectTrigger
            size="sm"
            className="w-36"
            aria-label={t('settings.cloudAccounts.rules.profile', 'Profile')}
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {profiles.map((profile) => (
              <SelectItem key={profile.id} value={profile.id}>
                {profile.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={busy || !pattern.trim() || !pickedProfile}
          onClick={() => void submit()}
        >
          {t('settings.cloudAccounts.rules.add', 'Add rule')}
        </Button>
      </div>
    </SettingsGroup>
  )
}
