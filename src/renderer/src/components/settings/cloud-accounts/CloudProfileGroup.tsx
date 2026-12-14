import { MoreHorizontal, Plus } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { useTranslate } from '@/i18n/use-translate'
import type {
  CloudAccount,
  CloudProfileView,
  CloudProviderInfo
} from '../../../../../shared/cloud-accounts/cloud-account-types'
import { SettingsGroup } from '../section-layout/SettingsGroup'
import { cloudAccountStatusLabel, cloudAccountStatusVariant } from './cloud-account-copy'

export type CloudProfileGroupProps = {
  profile: CloudProfileView
  providers: CloudProviderInfo[]
  busy: boolean
  testingAccountId: string | null
  onAddAccount: (profile: CloudProfileView, provider: CloudProviderInfo['id']) => void
  onTestAccount: (account: CloudAccount) => void
  onRemoveAccount: (account: CloudAccount) => void
  onMakeDefault: (profile: CloudProfileView) => void
  onRemoveProfile: (profile: CloudProfileView) => void
}

/** One profile: a row per provider, the account it uses there and whether its token still works. */
export function CloudProfileGroup({
  profile,
  providers,
  busy,
  testingAccountId,
  onAddAccount,
  onTestAccount,
  onRemoveAccount,
  onMakeDefault,
  onRemoveProfile
}: CloudProfileGroupProps): React.JSX.Element {
  const t = useTranslate()
  return (
    <SettingsGroup
      title={
        <span className="flex items-center gap-2">
          {profile.name}
          {profile.isDefault ? (
            <Badge variant="tag">{t('settings.cloudAccounts.profile.default', 'Default')}</Badge>
          ) : null}
        </span>
      }
      action={
        <DropdownMenu modal={false}>
          <DropdownMenuTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              disabled={busy}
              aria-label={t('settings.cloudAccounts.profile.more', 'More for {{name}}', {
                name: profile.name
              })}
            >
              <MoreHorizontal className="size-4" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {profile.isDefault ? null : (
              <DropdownMenuItem onSelect={() => onMakeDefault(profile)}>
                {t('settings.cloudAccounts.profile.makeDefault', 'Make default')}
              </DropdownMenuItem>
            )}
            {profile.isDefault ? null : <DropdownMenuSeparator />}
            <DropdownMenuItem variant="destructive" onSelect={() => onRemoveProfile(profile)}>
              {t('settings.cloudAccounts.profile.remove', 'Delete profile and its tokens')}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      }
    >
      {providers.map((provider) => {
        const account = profile.accounts.find((entry) => entry.provider === provider.id)
        return (
          <div
            key={provider.id}
            data-settings-row=""
            className="flex flex-wrap items-center gap-x-3 gap-y-1.5 py-2.5"
          >
            <span className="w-24 shrink-0 text-sm font-medium">{provider.label}</span>
            {account ? (
              <>
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate text-sm">{account.scopeName}</span>
                  {account.error || account.identity !== account.scopeName ? (
                    <span className="truncate text-xs text-muted-foreground">
                      {account.error ?? account.identity}
                    </span>
                  ) : null}
                </span>
                <Badge variant={cloudAccountStatusVariant(account)}>
                  {cloudAccountStatusLabel(account, t)}
                </Badge>
                <Button
                  type="button"
                  variant="outline"
                  size="xs"
                  disabled={busy || testingAccountId === account.id}
                  onClick={() => onTestAccount(account)}
                >
                  {testingAccountId === account.id
                    ? t('settings.cloudAccounts.account.testing', 'Checking…')
                    : t('settings.cloudAccounts.account.test', 'Test access')}
                </Button>
                <DropdownMenu modal={false}>
                  <DropdownMenuTrigger asChild>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-xs"
                      disabled={busy}
                      aria-label={t('settings.cloudAccounts.account.more', 'More for {{name}}', {
                        name: account.scopeName
                      })}
                    >
                      <MoreHorizontal className="size-3.5" />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    <DropdownMenuItem onSelect={() => onAddAccount(profile, provider.id)}>
                      {t('settings.cloudAccounts.account.replace', 'Replace token')}
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      variant="destructive"
                      onSelect={() => onRemoveAccount(account)}
                    >
                      {t('settings.cloudAccounts.account.remove', 'Remove account')}
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </>
            ) : (
              <>
                <span className="min-w-0 flex-1 text-sm text-muted-foreground">
                  {t('settings.cloudAccounts.account.none', 'No account')}
                </span>
                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  disabled={busy}
                  onClick={() => onAddAccount(profile, provider.id)}
                >
                  <Plus className="size-3" />
                  {t('settings.cloudAccounts.account.add', 'Add')}
                </Button>
              </>
            )}
          </div>
        )
      })}
    </SettingsGroup>
  )
}
