import { useEffect, useRef, useState } from 'react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { reviewTopoYamlApproval } from '@/runtime/repo-hooks/ensure-hooks-confirmed'
import { showTopoYamlReviewInspectionError } from '@/runtime/repo-hooks/hook-script-confirmation'
import { useAppStore } from '@/store/index'
import type { ExecutionHostId } from '../../../../../../shared/execution-host/execution-host'
import { SearchableSetting } from '../../section-layout/SearchableSetting'
import { searchKeywords } from '../../search/settings-search-keywords'
import { appStoreActions } from '@/store/actions'
import { useTopoYamlApprovalState } from './use-topo-yaml-approval-state'

type TopoYamlApprovalRowProps = {
  repoId: string
  hostId: ExecutionHostId
  hasSharedScript?: boolean
  hasSharedSetup: boolean
  forceVisible?: boolean
}

export async function requestSettingsTopoYamlApproval(
  repoId: string,
  scriptKind: 'setup' | 'archive',
  hostId: ExecutionHostId,
  signal: AbortSignal,
  onSettled: () => void,
  getState: () => ReturnType<typeof useAppStore.getState> = useAppStore.getState
): Promise<void> {
  try {
    const result = await reviewTopoYamlApproval(
      getState,
      repoId,
      scriptKind,
      hostId,
      'settings',
      undefined,
      signal
    )
    if (
      !signal.aborted &&
      result.decision === 'skip' &&
      result.skipReason === 'inspection-failed'
    ) {
      showTopoYamlReviewInspectionError()
    }
  } catch (error) {
    if (!signal.aborted) {
      console.error('Failed to review topo.yaml approval:', error)
      showTopoYamlReviewInspectionError()
    }
  } finally {
    if (!signal.aborted) {
      onSettled()
    }
  }
}

export function TopoYamlApprovalRow({
  repoId,
  hostId,
  hasSharedScript = true,
  hasSharedSetup,
  forceVisible = false
}: TopoYamlApprovalRowProps): React.JSX.Element | null {
  const t = useTranslate()
  const [pending, setPending] = useState(false)
  const abortRef = useRef<AbortController | null>(null)
  useEffect(
    () => () => {
      abortRef.current?.abort()
      abortRef.current = null
    },
    []
  )
  const {
    isPairedHost,
    pairedTrustLoading,
    pairedTrustError,
    retryPairedTrust,
    isApproved,
    hasPartialApproval,
    refreshDesktopResidue
  } = useTopoYamlApprovalState(repoId, hostId)
  const clearTopoHookTrustForRepo = appStoreActions.clearTopoHookTrustForRepo

  if (!hasSharedScript && !isApproved && !hasPartialApproval) {
    return null
  }

  const title = t(
    'components.settings.RepositoryHooksSection.topoYamlApprovalTitle',
    'topo.yaml scripts'
  )
  const description = t(
    'components.settings.RepositoryHooksSection.topoYamlApprovalDescription',
    'Approve shared repository scripts to run without prompting.'
  )

  const handleApprove = (): void => {
    abortRef.current?.abort()
    const controller = new AbortController()
    abortRef.current = controller
    setPending(true)
    void requestSettingsTopoYamlApproval(
      repoId,
      hasSharedSetup ? 'setup' : 'archive',
      hostId,
      controller.signal,
      () => {
        if (abortRef.current === controller) {
          abortRef.current = null
          setPending(false)
        }
      }
    )
  }

  const handleRevoke = (): void => {
    if (!isPairedHost) {
      clearTopoHookTrustForRepo(repoId, hostId)
      return
    }
    abortRef.current?.abort()
    const controller = new AbortController()
    abortRef.current = controller
    setPending(true)
    void Promise.resolve(clearTopoHookTrustForRepo(repoId, hostId))
      .catch(() => null)
      .finally(() => {
        refreshDesktopResidue()
        if (abortRef.current === controller) {
          abortRef.current = null
          setPending(false)
        }
      })
  }

  return (
    <SearchableSetting
      title={title}
      description={description}
      className="py-4"
      forceVisible={forceVisible}
      keywords={searchKeywords(
        [
          { key: 'auto.components.settings.repository.search.603c68b68c', fallback: 'topo.yaml' },
          {
            key: 'components.settings.RepositoryHooksSection.keywordApprove',
            fallback: 'approve'
          },
          {
            key: 'components.settings.RepositoryHooksSection.keywordApproval',
            fallback: 'approval'
          },
          { key: 'components.settings.RepositoryHooksSection.keywordTrust', fallback: 'trust' },
          { key: 'components.settings.RepositoryHooksSection.keywordRevoke', fallback: 'revoke' },
          {
            key: 'auto.components.settings.repository.search.8655e3387b',
            fallback: 'hooks',
            aliases: ['scripts']
          }
        ],
        t
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h5 className="text-sm font-semibold">{title}</h5>
            {pairedTrustLoading ? (
              <Badge variant="outline">
                {t('auto.components.settings.RepositoryHooksSection.673a7fd10e', 'Checking...')}
              </Badge>
            ) : pairedTrustError ? (
              <Badge variant="warning">
                {t(
                  'components.settings.RepositoryHooksSection.topoYamlApprovalUnavailable',
                  'Server approval unavailable'
                )}
              </Badge>
            ) : isApproved ? (
              <Badge variant="success">
                {t('components.settings.RepositoryHooksSection.topoYamlApproved', 'Approved')}
              </Badge>
            ) : hasPartialApproval ? (
              <Badge variant="warning">
                {t(
                  'components.settings.RepositoryHooksSection.topoYamlPartiallyApproved',
                  'Partially approved'
                )}
              </Badge>
            ) : (
              <Badge variant="warning">
                {t(
                  'components.settings.RepositoryHooksSection.topoYamlNeedsApproval',
                  'Needs approval'
                )}
              </Badge>
            )}
          </div>
          <p className="text-xs text-muted-foreground">{description}</p>
        </div>
        <div className="flex items-center gap-2">
          {(isApproved || hasPartialApproval) && (
            <Button
              type="button"
              variant="ghost"
              size="xs"
              disabled={pending || pairedTrustLoading}
              onClick={handleRevoke}
              aria-label={t(
                'components.settings.RepositoryHooksSection.revokeTopoYamlApprovalAria',
                'Revoke approval of topo.yaml scripts'
              )}
            >
              {t('components.settings.RepositoryHooksSection.revokeTopoYamlApproval', 'Revoke')}
            </Button>
          )}
          {pairedTrustError && (
            <Button
              type="button"
              variant="outline"
              size="xs"
              disabled={pending}
              onClick={retryPairedTrust}
            >
              {t('common.retry', 'Retry')}
            </Button>
          )}
          {!pairedTrustError && !isApproved && hasSharedScript && (
            <Button
              type="button"
              variant="outline"
              size="xs"
              disabled={pending || pairedTrustLoading}
              onClick={handleApprove}
              aria-label={t(
                'components.settings.RepositoryHooksSection.approveTopoYamlAria',
                'Approve topo.yaml scripts'
              )}
            >
              {t('components.settings.RepositoryHooksSection.approveTopoYaml', 'Approve')}
            </Button>
          )}
        </div>
      </div>
    </SearchableSetting>
  )
}
