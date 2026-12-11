import { useCallback, useEffect, useState } from 'react'
import { toast } from 'sonner'
import { LoadingSpinner } from '@/components/ui/LoadingSpinner'
import { useTranslate } from '@/i18n/use-translate'
import type { Repo } from '../../../../../shared/repository/repo-types'
import type { CloudProjectView } from '../../../../../shared/cloud-accounts/cloud-account-types'
import { ProjectCloudAccountsView } from './ProjectCloudAccountsView'
import {
  CLOUD_ACCOUNTS_CHANGED_EVENT,
  announceCloudAccountsChanged,
  pinCloudProject,
  readCloudProject,
  setCloudProjectProvider
} from './cloud-accounts-rpc'
import { openCloudAccountsSettings } from './open-cloud-accounts-settings'

const errorText = (error: unknown): string =>
  error instanceof Error ? error.message.replace(/^[a-z_]+:\s*/, '') : String(error)

async function applyChange(
  change: () => Promise<CloudProjectView>
): Promise<CloudProjectView | null> {
  try {
    const view = await change()
    announceCloudAccountsChanged()
    return view
  } catch (error) {
    toast.error(errorText(error))
    return null
  }
}

/** Project › Cloud accounts: which account each provider uses here, and why. */
export function ProjectCloudAccountsSection({ repo }: { repo: Repo }): React.JSX.Element {
  const t = useTranslate()
  const [view, setView] = useState<CloudProjectView | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    try {
      setView(await readCloudProject(repo.id))
      setError(null)
    } catch (caught) {
      setError(errorText(caught))
    }
  }, [repo.id])

  useEffect(() => {
    void load()
    const reload = (): void => void load()
    window.addEventListener(CLOUD_ACCOUNTS_CHANGED_EVENT, reload)
    return () => window.removeEventListener(CLOUD_ACCOUNTS_CHANGED_EVENT, reload)
  }, [load])

  const run = async (change: () => Promise<CloudProjectView>): Promise<void> => {
    setBusy(true)
    const next = await applyChange(change)
    if (next) {
      setView(next)
    }
    setBusy(false)
  }

  if (error) {
    return (
      <p className="text-sm text-muted-foreground">
        {t(
          'settings.cloudAccounts.project.loadFailed',
          'Couldn’t read this project’s cloud accounts: {{error}}',
          {
            error
          }
        )}
      </p>
    )
  }
  if (!view) {
    return <LoadingSpinner className="size-4" />
  }
  return (
    <ProjectCloudAccountsView
      view={view}
      busy={busy}
      onManage={openCloudAccountsSettings}
      onPickProvider={(provider, profileId) =>
        void run(() => setCloudProjectProvider(repo.id, provider, profileId))
      }
      onTogglePin={(pinned) =>
        void run(() => pinCloudProject(repo.id, pinned ? (view.profile?.id ?? null) : null))
      }
    />
  )
}
