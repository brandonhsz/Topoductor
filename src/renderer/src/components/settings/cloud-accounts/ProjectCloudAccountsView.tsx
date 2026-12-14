import { TriangleAlert } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { useTranslate } from '@/i18n/use-translate'
import type {
  CloudProjectProviderView,
  CloudProjectView,
  CloudProviderId
} from '../../../../../shared/cloud-accounts/cloud-account-types'
import { SettingsSwitchRow } from '../form-controls/SettingsFormControls'
import { SettingsGroup } from '../section-layout/SettingsGroup'
import {
  cloudAccountStatusLabel,
  cloudAccountStatusVariant,
  cloudProjectSourceLabel
} from './cloud-account-copy'

// Radix forbids an empty item value; this one means "follow the project's profile".
const FOLLOW = '__follow__'
const NONE = 'none'

export type ProjectCloudAccountsViewProps = {
  view: CloudProjectView
  busy: boolean
  onPickProvider: (provider: CloudProviderId, profileId: string | null) => void
  onTogglePin: (pinned: boolean) => void
  onManage: () => void
}

function MismatchNotice({ entry }: { entry: CloudProjectProviderView }): React.JSX.Element | null {
  const t = useTranslate()
  if (!entry.mismatch || !entry.account) {
    return null
  }
  return (
    <div
      role="status"
      className="flex items-start gap-2 rounded-md border border-status-warning-border bg-status-warning-background px-3 py-2 text-xs text-status-warning-text"
    >
      <TriangleAlert className="mt-px size-3.5 shrink-0" />
      <span>
        {t(
          'settings.cloudAccounts.project.mismatch',
          '{{file}} points at {{found}}, but this project uses {{account}} ({{expected}}) for {{provider}}. Deploys from here would go to the account in {{file}}.',
          {
            file: entry.mismatch.file,
            found: entry.mismatch.found,
            account: entry.account.scopeName,
            expected: entry.mismatch.expected,
            provider: entry.label
          }
        )}
      </span>
    </div>
  )
}

export function ProjectCloudAccountsView({
  view,
  busy,
  onPickProvider,
  onTogglePin,
  onManage
}: ProjectCloudAccountsViewProps): React.JSX.Element {
  const t = useTranslate()
  if (view.profiles.length === 0) {
    return (
      <SettingsGroup title={t('settings.cloudAccounts.project.title', 'Cloud accounts')}>
        <div data-settings-row="" className="flex items-center gap-3 py-3">
          <p className="min-w-0 flex-1 text-sm text-muted-foreground">
            {t(
              'settings.cloudAccounts.project.empty',
              'No cloud profiles yet. Add your Vercel and Cloudflare accounts once and every project picks the right one.'
            )}
          </p>
          <Button type="button" size="sm" variant="outline" onClick={onManage}>
            {t('settings.cloudAccounts.project.manage', 'Manage accounts')}
          </Button>
        </div>
      </SettingsGroup>
    )
  }
  const sourceText = cloudProjectSourceLabel(view.source, t)
  const mismatches = view.providers.filter((entry) => entry.mismatch)

  return (
    <div className="flex flex-col gap-7">
      <SettingsGroup
        title={t('settings.cloudAccounts.project.title', 'Cloud accounts')}
        description={t(
          'settings.cloudAccounts.project.description',
          'Terminals, agents and workers you open in this project use these accounts.'
        )}
        action={
          <Button type="button" size="xs" variant="ghost" onClick={onManage}>
            {t('settings.cloudAccounts.project.manage', 'Manage accounts')}
          </Button>
        }
      >
        <div data-settings-row="" className="flex flex-wrap items-center gap-2 py-3">
          <span className="text-sm text-muted-foreground">
            {t('settings.cloudAccounts.project.activeProfile', 'Active profile')}
          </span>
          <Badge variant="secondary">
            {view.profile?.name ?? t('settings.cloudAccounts.project.noProfile', 'None')}
          </Badge>
          <span className="text-xs text-muted-foreground">{sourceText}</span>
        </div>
        {mismatches.length > 0 ? (
          <div data-settings-row="" className="flex flex-col gap-2 py-3">
            {mismatches.map((entry) => (
              <MismatchNotice key={entry.provider} entry={entry} />
            ))}
          </div>
        ) : null}
        {view.providers.map((entry) => {
          const value = entry.source === 'override' ? (entry.account?.profileId ?? NONE) : FOLLOW
          const profileName = view.profile?.name ?? ''
          return (
            <div
              key={entry.provider}
              data-settings-row=""
              className="flex flex-wrap items-center gap-x-3 gap-y-2 py-3"
            >
              <span className="w-24 shrink-0 text-sm font-medium">{entry.label}</span>
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="flex items-center gap-2 truncate text-sm">
                  {entry.account ? (
                    <>
                      {entry.account.scopeName}
                      <Badge variant={cloudAccountStatusVariant(entry.account)}>
                        {cloudAccountStatusLabel(entry.account, t)}
                      </Badge>
                    </>
                  ) : (
                    <span className="text-muted-foreground">
                      {t('settings.cloudAccounts.project.noAccount', 'No account')}
                    </span>
                  )}
                </span>
                <span className="truncate text-xs text-muted-foreground">
                  {entry.source === 'override'
                    ? t('settings.cloudAccounts.project.chosenHere', 'Chosen for this project')
                    : sourceText}
                </span>
              </span>
              <Select
                value={value}
                disabled={busy}
                onValueChange={(next) => {
                  if (next !== value) {
                    onPickProvider(entry.provider, next === FOLLOW ? null : next)
                  }
                }}
              >
                <SelectTrigger
                  size="sm"
                  className="w-72"
                  aria-label={t(
                    'settings.cloudAccounts.project.pickFor',
                    'Account for {{provider}}',
                    {
                      provider: entry.label
                    }
                  )}
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={FOLLOW}>
                    {t('settings.cloudAccounts.project.follow', 'Follow profile ({{name}})', {
                      name: profileName
                    })}
                  </SelectItem>
                  {view.profiles
                    .filter((profile) => profile.id !== view.profile?.id)
                    .map((profile) => {
                      const account = profile.accounts.find(
                        (candidate) => candidate.provider === entry.provider
                      )
                      return (
                        <SelectItem key={profile.id} value={profile.id} disabled={!account}>
                          {account
                            ? `${account.scopeName} · ${profile.name}`
                            : t(
                                'settings.cloudAccounts.project.profileWithout',
                                '{{name}} (no {{provider}} account)',
                                { name: profile.name, provider: entry.label }
                              )}
                        </SelectItem>
                      )
                    })}
                  <SelectItem value={NONE}>
                    {t('settings.cloudAccounts.project.noneHere', 'None in this project')}
                  </SelectItem>
                </SelectContent>
              </Select>
            </div>
          )
        })}
        <SettingsSwitchRow
          label={t('settings.cloudAccounts.project.pin', 'Pin the profile to this project')}
          description={
            view.pinned
              ? t(
                  'settings.cloudAccounts.project.pinOn',
                  'This project uses {{name}} even if the rules change or you move its folder.',
                  { name: view.profile?.name ?? '' }
                )
              : t(
                  'settings.cloudAccounts.project.pinOff',
                  'The profile comes from the rules now. Pin it so it stays put.'
                )
          }
          checked={view.pinned}
          disabled={busy || !view.profile}
          onChange={() => onTogglePin(!view.pinned)}
        />
      </SettingsGroup>

      <SettingsGroup
        title={t('settings.cloudAccounts.project.envTitle', 'What terminals and agents get')}
        description={t(
          'settings.cloudAccounts.project.envDescription',
          'Read from the Keychain when each terminal opens; nothing is written to disk or the repo. Terminals already open keep their variables.'
        )}
      >
        <div data-settings-row="" className="py-3">
          {view.env.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              {t('settings.cloudAccounts.project.envEmpty', 'No variables: no account applies.')}
            </p>
          ) : (
            <pre className="overflow-x-auto rounded-md bg-muted/50 px-3 py-2.5 font-mono text-xs leading-5 scrollbar-sleek">
              {view.env
                .map(
                  (entry) =>
                    `${entry.name}=${entry.preview}${entry.secret ? `  # ${t('settings.cloudAccounts.project.fromKeychain', 'Keychain')}` : ''}`
                )
                .join('\n')}
            </pre>
          )}
        </div>
      </SettingsGroup>
    </div>
  )
}
