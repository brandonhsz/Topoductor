import { useState } from 'react'
import { KeyRound, Plus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useTranslate } from '@/i18n/use-translate'
import type {
  CloudAccount,
  CloudAccountsOverview,
  CloudProfileView,
  CloudProviderId,
  CloudRuleKind,
  CloudRuleView
} from '../../../../../shared/cloud-accounts/cloud-account-types'
import { CloudProfileGroup } from './CloudProfileGroup'
import { CloudRulesGroup } from './CloudRulesGroup'

export type CloudAccountsSettingsViewProps = {
  overview: CloudAccountsOverview
  busy: boolean
  testingAccountId: string | null
  onAddAccount: (profile?: CloudProfileView, provider?: CloudProviderId) => void
  onTestAccount: (account: CloudAccount) => void
  onRemoveAccount: (account: CloudAccount) => void
  onAddProfile: (name: string) => Promise<boolean>
  onMakeDefault: (profile: CloudProfileView) => void
  onRemoveProfile: (profile: CloudProfileView) => void
  onAddRule: (rule: { kind: CloudRuleKind; pattern: string; profileId: string }) => Promise<boolean>
  onRemoveRule: (rule: CloudRuleView) => void
}

export function CloudAccountsSettingsView({
  overview,
  busy,
  testingAccountId,
  onAddAccount,
  onTestAccount,
  onRemoveAccount,
  onAddProfile,
  onMakeDefault,
  onRemoveProfile,
  onAddRule,
  onRemoveRule
}: CloudAccountsSettingsViewProps): React.JSX.Element {
  const t = useTranslate()
  const [newProfile, setNewProfile] = useState('')
  const hasProfiles = overview.profiles.length > 0

  const submitProfile = async (): Promise<void> => {
    const name = newProfile.trim()
    if (name && (await onAddProfile(name))) {
      setNewProfile('')
    }
  }

  return (
    <div className="flex flex-col gap-7">
      <div className="flex flex-wrap items-center gap-3">
        <p className="flex min-w-0 flex-1 items-center gap-2 text-settings-detail text-muted-foreground">
          <KeyRound className="size-3.5 shrink-0" />
          {overview.vault === 'keychain'
            ? t(
                'settings.cloudAccounts.vaultKeychain',
                'Tokens live in the macOS Keychain. New terminals, agents and workers get the project’s account as environment variables.'
              )
            : overview.vault === 'sealed-file'
              ? t(
                  'settings.cloudAccounts.vaultSealed',
                  'Tokens are sealed with this computer’s secure storage. New terminals, agents and workers get the project’s account as environment variables.'
                )
              : t(
                  'settings.cloudAccounts.vaultUnavailable',
                  'This computer has no secure storage, so Topo can’t keep tokens here.'
                )}
        </p>
        <Button
          type="button"
          size="sm"
          disabled={busy || !hasProfiles || overview.vault === 'unavailable'}
          onClick={() => onAddAccount()}
        >
          <Plus className="size-3.5" />
          {t('settings.cloudAccounts.addAccount', 'Add account')}
        </Button>
      </div>

      {overview.profiles.map((profile) => (
        <CloudProfileGroup
          key={profile.id}
          profile={profile}
          providers={overview.providers}
          busy={busy}
          testingAccountId={testingAccountId}
          onAddAccount={onAddAccount}
          onTestAccount={onTestAccount}
          onRemoveAccount={onRemoveAccount}
          onMakeDefault={onMakeDefault}
          onRemoveProfile={onRemoveProfile}
        />
      ))}

      <div className="flex flex-col gap-1.5">
        {hasProfiles ? null : (
          <p className="text-sm text-muted-foreground">
            {t(
              'settings.cloudAccounts.empty',
              'Start with a profile per account set, such as Personal and your company.'
            )}
          </p>
        )}
        <div className="flex items-center gap-2">
          <Input
            className="h-8 max-w-64"
            value={newProfile}
            placeholder={t('settings.cloudAccounts.newProfilePlaceholder', 'New profile name')}
            aria-label={t('settings.cloudAccounts.newProfile', 'New profile')}
            onChange={(event) => setNewProfile(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
                event.preventDefault()
                void submitProfile()
              }
            }}
          />
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={busy || !newProfile.trim()}
            onClick={() => void submitProfile()}
          >
            {t('settings.cloudAccounts.newProfile', 'New profile')}
          </Button>
        </div>
      </div>

      {hasProfiles ? (
        <CloudRulesGroup
          rules={overview.rules}
          profiles={overview.profiles}
          unmatchedProjectCount={overview.unmatchedProjectCount}
          busy={busy}
          onAddRule={onAddRule}
          onRemoveRule={onRemoveRule}
        />
      ) : null}
    </div>
  )
}
