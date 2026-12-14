import { useCallback, useEffect, useState } from 'react'
import { toast } from 'sonner'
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
import { LoadingSpinner } from '@/components/ui/LoadingSpinner'
import { useTranslate } from '@/i18n/use-translate'
import type {
  CloudAccountsOverview,
  CloudProfileView,
  CloudProviderId
} from '../../../../../shared/cloud-accounts/cloud-account-types'
import { CloudAccountAddDialog } from './CloudAccountAddDialog'
import { CloudAccountsSettingsView } from './CloudAccountsSettingsView'
import {
  CLOUD_ACCOUNTS_CHANGED_EVENT,
  announceCloudAccountsChanged,
  readCloudAccountsOverview,
  removeCloudAccount,
  removeCloudProfile,
  removeCloudRule,
  saveCloudProfile,
  saveCloudRule,
  testCloudAccount
} from './cloud-accounts-rpc'

const errorText = (error: unknown): string =>
  error instanceof Error ? error.message.replace(/^[a-z_]+:\s*/, '') : String(error)

async function attempt(change: () => Promise<unknown>): Promise<boolean> {
  try {
    await change()
    announceCloudAccountsChanged()
    return true
  } catch (error) {
    toast.error(errorText(error))
    return false
  }
}

type AddTarget = { profileId?: string; provider?: CloudProviderId }

export function CloudAccountsSettingsPane(): React.JSX.Element {
  const t = useTranslate()
  const [overview, setOverview] = useState<CloudAccountsOverview | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [testingAccountId, setTestingAccountId] = useState<string | null>(null)
  const [addTarget, setAddTarget] = useState<AddTarget | null>(null)
  const [removing, setRemoving] = useState<CloudProfileView | null>(null)

  const load = useCallback(async () => {
    try {
      setOverview(await readCloudAccountsOverview())
      setLoadError(null)
    } catch (error) {
      setLoadError(errorText(error))
    }
  }, [])

  useEffect(() => {
    void load()
    const reload = (): void => void load()
    window.addEventListener(CLOUD_ACCOUNTS_CHANGED_EVENT, reload)
    return () => window.removeEventListener(CLOUD_ACCOUNTS_CHANGED_EVENT, reload)
  }, [load])

  const run = async (change: () => Promise<unknown>): Promise<boolean> => {
    setBusy(true)
    const ok = await attempt(change)
    setBusy(false)
    return ok
  }

  if (loadError) {
    return (
      <div className="flex items-center gap-3 text-sm text-muted-foreground">
        <span className="min-w-0 flex-1">
          {t('settings.cloudAccounts.loadFailed', 'Couldn’t read cloud accounts: {{error}}', {
            error: loadError
          })}
        </span>
        <Button type="button" size="xs" variant="outline" onClick={() => void load()}>
          {t('settings.cloudAccounts.retry', 'Retry')}
        </Button>
      </div>
    )
  }
  if (!overview) {
    return <LoadingSpinner className="size-4" />
  }

  return (
    <>
      <CloudAccountsSettingsView
        overview={overview}
        busy={busy}
        testingAccountId={testingAccountId}
        onAddAccount={(profile, provider) =>
          setAddTarget({ profileId: profile?.id, provider: provider })
        }
        onTestAccount={(account) => {
          setTestingAccountId(account.id)
          void attempt(async () => {
            const result = await testCloudAccount(account.id)
            if (result.status === 'invalid') {
              toast.error(
                result.error ??
                  t('settings.cloudAccounts.account.testFailed', 'This token no longer works.')
              )
            } else {
              toast.success(
                t('settings.cloudAccounts.account.testOk', '{{name}} answers.', {
                  name: result.scopeName
                })
              )
            }
          }).then(() => setTestingAccountId(null))
        }}
        onRemoveAccount={(account) => void run(() => removeCloudAccount(account.id))}
        onAddProfile={(name) => run(() => saveCloudProfile({ name }))}
        onMakeDefault={(profile) =>
          void run(() => saveCloudProfile({ id: profile.id, name: profile.name, isDefault: true }))
        }
        onRemoveProfile={setRemoving}
        onAddRule={(rule) => run(() => saveCloudRule(rule))}
        onRemoveRule={(rule) => void run(() => removeCloudRule(rule.id))}
      />
      <CloudAccountAddDialog
        open={addTarget !== null}
        onOpenChange={(open) => {
          if (!open) {
            setAddTarget(null)
          }
        }}
        profiles={overview.profiles}
        providers={overview.providers}
        initialProfileId={addTarget?.profileId}
        initialProvider={addTarget?.provider}
        onAdded={announceCloudAccountsChanged}
      />
      <Dialog open={removing !== null} onOpenChange={(open) => (open ? null : setRemoving(null))}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>
              {t('settings.cloudAccounts.profile.removeTitle', 'Delete {{name}}?', {
                name: removing?.name ?? ''
              })}
            </DialogTitle>
            <DialogDescription>
              {t(
                'settings.cloudAccounts.profile.removeDescription',
                'Its tokens leave the Keychain and its rules go with it. Projects that used it fall back to the rules or the default profile.'
              )}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <DialogCancel />
            <Button
              type="button"
              size="sm"
              variant="destructive"
              disabled={busy}
              onClick={() => {
                const profile = removing
                setRemoving(null)
                if (profile) {
                  void run(() => removeCloudProfile(profile.id))
                }
              }}
            >
              {t('settings.cloudAccounts.profile.removeConfirm', 'Delete profile')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}
