import { useId, useState } from 'react'
import { ExternalLink, Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { DialogCancel } from '@/components/ui/dialog-parts'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { useTranslate } from '@/i18n/use-translate'
import { openAppHttpLink } from '@/lib/browser/navigation/app-http-link-open'
import {
  isCloudProviderId,
  type CloudProfileView,
  type CloudProviderId,
  type CloudProviderInfo,
  type CloudTokenInspection
} from '../../../../../shared/cloud-accounts/cloud-account-types'
import { SettingsSegmentedControl } from '../form-controls/SettingsSegmentedControl'
import { addCloudAccount, inspectCloudToken } from './cloud-accounts-rpc'

const errorText = (error: unknown): string =>
  error instanceof Error ? error.message.replace(/^[a-z_]+:\s*/, '') : String(error)

export type CloudAccountAddDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  profiles: CloudProfileView[]
  providers: CloudProviderInfo[]
  initialProfileId?: string
  initialProvider?: CloudProviderId
  onAdded: () => void
}

/** Paste a token, let the provider say whose it is, then keep it in the keychain. */
async function inspectTokenOrError(
  provider: CloudProviderId,
  token: string
): Promise<{ inspection: CloudTokenInspection } | { error: string }> {
  try {
    return { inspection: await inspectCloudToken(provider, token) }
  } catch (caught) {
    return { error: errorText(caught) }
  }
}

export function CloudAccountAddDialog(props: CloudAccountAddDialogProps): React.JSX.Element {
  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      {props.open ? <CloudAccountAddDialogBody {...props} /> : null}
    </Dialog>
  )
}

function CloudAccountAddDialogBody({
  onOpenChange,
  profiles,
  providers,
  initialProfileId,
  initialProvider,
  onAdded
}: CloudAccountAddDialogProps): React.JSX.Element {
  const t = useTranslate()
  const tokenId = useId()
  const [provider, setProvider] = useState<CloudProviderId>(initialProvider ?? 'vercel')
  const [profileId, setProfileId] = useState(initialProfileId ?? profiles[0]?.id ?? '')
  const [token, setToken] = useState('')
  const [inspection, setInspection] = useState<CloudTokenInspection | null>(null)
  const [scopeId, setScopeId] = useState('')
  const [phase, setPhase] = useState<'idle' | 'checking' | 'saving'>('idle')
  const [error, setError] = useState<string | null>(null)
  const info = providers.find((entry) => entry.id === provider)
  const profile = profiles.find((entry) => entry.id === profileId)
  const replacing = profile?.accounts.find((account) => account.provider === provider)

  const resetCheck = (): void => {
    setInspection(null)
    setScopeId('')
    setError(null)
  }

  const check = async (): Promise<void> => {
    setPhase('checking')
    setError(null)
    const result = await inspectTokenOrError(provider, token.trim())
    if ('error' in result) {
      setError(result.error)
    } else {
      setInspection(result.inspection)
      // A team is what a company profile usually wants; a personal scope otherwise.
      const scopes = result.inspection.scopes
      setScopeId((scopes.find((scope) => scope.kind !== 'personal') ?? scopes[0])?.id ?? '')
    }
    setPhase('idle')
  }

  const save = async (): Promise<void> => {
    setPhase('saving')
    setError(null)
    try {
      await addCloudAccount({ profileId, provider, token: token.trim(), scopeId })
      onAdded()
      onOpenChange(false)
    } catch (caught) {
      setError(errorText(caught))
      setPhase('idle')
    }
  }

  const busy = phase !== 'idle'
  const canCheck = !busy && token.trim().length >= 8 && Boolean(profileId)

  return (
    <DialogContent className="sm:max-w-md">
      <DialogHeader>
        <DialogTitle>{t('settings.cloudAccounts.add.title', 'Add cloud account')}</DialogTitle>
        <DialogDescription>
          {t(
            'settings.cloudAccounts.add.description',
            'Paste an API token. Topo checks it with the provider and keeps it in the macOS Keychain; it is never shown again.'
          )}
        </DialogDescription>
      </DialogHeader>
      <div className="flex flex-col gap-4">
        <SettingsSegmentedControl
          ariaLabel={t('settings.cloudAccounts.add.provider', 'Provider')}
          value={provider}
          options={providers.map((entry) => ({ value: entry.id, label: entry.label }))}
          onChange={(next) => {
            if (isCloudProviderId(next)) {
              setProvider(next)
              resetCheck()
            }
          }}
        />
        <div className="flex flex-col gap-1.5">
          <Label>{t('settings.cloudAccounts.add.profile', 'Profile')}</Label>
          <Select value={profileId} onValueChange={setProfileId} disabled={busy}>
            <SelectTrigger size="sm" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {profiles.map((entry) => (
                <SelectItem key={entry.id} value={entry.id}>
                  {entry.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {replacing ? (
            <p className="text-xs text-muted-foreground">
              {t(
                'settings.cloudAccounts.add.replaces',
                'Replaces {{name}}: a profile keeps one account per provider.',
                { name: replacing.scopeName }
              )}
            </p>
          ) : null}
        </div>
        <div className="flex flex-col gap-1.5">
          <div className="flex items-center justify-between gap-2">
            <Label htmlFor={tokenId}>{t('settings.cloudAccounts.add.token', 'API token')}</Label>
            {info ? (
              <Button
                type="button"
                variant="link"
                size="inline"
                onClick={() => openAppHttpLink(info.tokenUrl, { destination: 'system' })}
              >
                {t('settings.cloudAccounts.add.createToken', 'Create a token in {{provider}}', {
                  provider: info.label
                })}
                <ExternalLink className="size-3" />
              </Button>
            ) : null}
          </div>
          <Input
            id={tokenId}
            type="password"
            autoComplete="off"
            spellCheck={false}
            value={token}
            disabled={busy}
            aria-invalid={error !== null && inspection === null}
            onChange={(event) => {
              setToken(event.target.value)
              resetCheck()
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && canCheck && !inspection) {
                event.preventDefault()
                void check()
              }
            }}
          />
          {provider === 'cloudflare' ? (
            <p className="text-xs text-muted-foreground">
              {t(
                'settings.cloudAccounts.add.cloudflareHint',
                'Use a token limited to the permissions you deploy with, such as Workers and Pages edit.'
              )}
            </p>
          ) : null}
        </div>
        {inspection ? (
          <div className="flex flex-col gap-1.5">
            <Label>
              {provider === 'vercel'
                ? t('settings.cloudAccounts.add.team', 'Team')
                : t('settings.cloudAccounts.add.account', 'Account')}
            </Label>
            <Select value={scopeId} onValueChange={setScopeId} disabled={busy}>
              <SelectTrigger size="sm" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {inspection.scopes.map((scope) => (
                  <SelectItem key={scope.id} value={scope.id}>
                    {scope.kind === 'personal'
                      ? t('settings.cloudAccounts.add.personalScope', '{{name}} (personal)', {
                          name: scope.name
                        })
                      : scope.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <p className="text-xs text-muted-foreground">
              {t('settings.cloudAccounts.add.detected', 'Token of {{identity}}', {
                identity: inspection.identity
              })}
            </p>
          </div>
        ) : null}
        {error ? (
          <p role="alert" className="text-xs text-destructive">
            {error}
          </p>
        ) : null}
      </div>
      <DialogFooter>
        <DialogCancel disabled={phase === 'saving'} />
        {inspection ? (
          <Button type="button" size="sm" disabled={busy || !scopeId} onClick={() => void save()}>
            {phase === 'saving' ? <Loader2 className="size-4 animate-spin" /> : null}
            {t('settings.cloudAccounts.add.save', 'Save to Keychain')}
          </Button>
        ) : (
          <Button type="button" size="sm" disabled={!canCheck} onClick={() => void check()}>
            {phase === 'checking' ? <Loader2 className="size-4 animate-spin" /> : null}
            {t('settings.cloudAccounts.add.check', 'Check token')}
          </Button>
        )}
      </DialogFooter>
    </DialogContent>
  )
}
