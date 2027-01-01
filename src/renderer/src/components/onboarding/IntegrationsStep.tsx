import { useCallback, useEffect, useMemo, useState } from 'react'
import { Check, Copy, Download, ExternalLink, Github, Terminal } from 'lucide-react'
import { toast } from 'sonner'
import { LinearIcon } from '@/components/icons/LinearIcon'
import { Button } from '@/components/ui/button'
import { Collapse } from '@/components/ui/collapse'
import { LinearApiKeyDialog } from '@/components/integrations/task-trackers/linear-api-key-dialog'
import type { useAppStore } from '@/store/index'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import { IntegrationStatusPill } from '@/components/integrations/presentation/integration-status-pill'
import { cn } from '@/lib/class-names'
import { OnboardingInlineCommandTerminal } from './OnboardingInlineCommandTerminal'
import { useTranslate } from '@/i18n/use-translate'
import { openAppHttpLink } from '@/lib/browser/navigation/app-http-link-open'
import { appStoreActions } from '@/store/actions'
import { isWindowsUserAgent } from '@/app-shell/platform/user-agent-platform'
import { resolveGitHubCliInstallPlan } from './github-cli-install-command'
import { hasUsableLinearAccess } from '#shared/linear/linear-usable-access'

type GitHubSetupState = 'checking' | 'connected' | 'not-installed' | 'not-authenticated'

function getGitHubSetupState(
  status: ReturnType<typeof useAppStore.getState>['preflightStatus']
): GitHubSetupState {
  if (!status) {
    return 'checking'
  }
  if (!status.gh.installed) {
    return 'not-installed'
  }
  return status.gh.authenticated ? 'connected' : 'not-authenticated'
}

export function GitHubRow(props: { compact?: boolean } = {}): React.JSX.Element {
  const t = useTranslate()
  const { compact = false } = props
  const preflightStatus = useAppStoreKey('preflightStatus')
  const preflightStatusLoading = useAppStoreKey('preflightStatusLoading')
  const preflightStatusContextKey = useAppStoreKey('preflightStatusContextKey')
  const preflightFailed = useAppStoreKey('preflightStatusError', (error) => error !== null)
  const refreshPreflightStatus = appStoreActions.refreshPreflightStatus

  const state: GitHubSetupState = preflightStatusLoading
    ? 'checking'
    : getGitHubSetupState(preflightStatus)
  const [openTerminal, setOpenTerminal] = useState<'install' | 'auth' | null>(null)
  const githubTerminalOpen = openTerminal === 'auth'
  const installPlan = useMemo(
    () =>
      resolveGitHubCliInstallPlan({
        isWindows: isWindowsUserAgent(),
        preflightContextKey: preflightStatusContextKey
      }),
    [preflightStatusContextKey]
  )
  const handleInstallFinished = useCallback(
    (exitCode: number | null) => {
      if (exitCode === 0) {
        void refreshPreflightStatus({ force: true, wakeWslDistro: true })
      }
    },
    [refreshPreflightStatus]
  )
  const copyInstallCommand = async (): Promise<void> => {
    try {
      await window.api.ui.writeClipboardText(installPlan.command)
      toast.success(
        t(
          'components.onboarding.integrations.github.installCopied',
          'Copied the gh install command.'
        )
      )
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error))
    }
  }

  const needsAttention = state === 'not-installed' || state === 'not-authenticated'
  const showInstallPreview = state === 'not-installed' && openTerminal !== 'install'

  return (
    <div
      className={cn(
        'overflow-hidden rounded-xl border bg-card transition-shadow',
        needsAttention
          ? 'border-status-warning-border ring-4 ring-status-warning-background'
          : 'border-border'
      )}
    >
      <div
        className={cn(
          compact
            ? 'flex flex-col gap-3 p-4'
            : 'flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:gap-4 sm:p-5'
        )}
      >
        <div className={cn('flex items-start gap-3', compact ? '' : 'min-w-0 flex-1 sm:gap-4')}>
          <div className="flex size-10 shrink-0 items-center justify-center rounded-lg border border-border bg-background text-foreground">
            <Github className="size-5" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-[15px] font-semibold leading-tight text-foreground">
                {t('auto.components.onboarding.IntegrationsStep.217beb0658', 'GitHub')}
              </h3>
              {state === 'connected' ? (
                <IntegrationStatusPill tone="connected">
                  {t('auto.components.onboarding.IntegrationsStep.c91a5782f1', 'Connected')}
                </IntegrationStatusPill>
              ) : state === 'not-installed' ? (
                <IntegrationStatusPill tone="attention">
                  {t('auto.components.onboarding.IntegrationsStep.5c115cb713', 'CLI not installed')}
                </IntegrationStatusPill>
              ) : state === 'not-authenticated' ? (
                <IntegrationStatusPill tone="attention">
                  {t('auto.components.onboarding.IntegrationsStep.8405043962', 'Sign in needed')}
                </IntegrationStatusPill>
              ) : (
                <IntegrationStatusPill tone="neutral">
                  {preflightFailed && !preflightStatusLoading
                    ? t('components.integrations.statusUnavailable', 'Unavailable')
                    : t('auto.components.onboarding.IntegrationsStep.c1547656f0', 'Checking…')}
                </IntegrationStatusPill>
              )}
            </div>
            <p className="mt-1 text-[13px] leading-relaxed text-muted-foreground">
              {t(
                'auto.components.onboarding.IntegrationsStep.50db38cf4b',
                'Pull requests, issues, and check status.'
              )}
            </p>
          </div>
        </div>
        <div className={cn('flex items-center gap-2', compact ? 'flex-wrap' : 'sm:shrink-0')}>
          {state === 'not-installed' ? (
            <>
              <Button
                size="sm"
                className="max-sm:flex-1"
                disabled={openTerminal === 'install'}
                onClick={() => setOpenTerminal('install')}
              >
                <Download className="size-3.5" />
                {openTerminal === 'install'
                  ? t('components.onboarding.integrations.github.installing', 'Installing gh')
                  : t('auto.components.onboarding.IntegrationsStep.bd5d976fb2', 'Install gh')}
              </Button>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={t(
                  'components.onboarding.integrations.github.copyInstallCommand',
                  'Copy gh install command'
                )}
                onClick={() => void copyInstallCommand()}
              >
                <Copy className="size-3.5" />
              </Button>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={t(
                  'components.onboarding.integrations.github.installDocs',
                  'Open GitHub CLI install guide'
                )}
                onClick={(event) => openAppHttpLink('https://cli.github.com', { event })}
              >
                <ExternalLink className="size-3.5" />
              </Button>
            </>
          ) : null}
          {state === 'not-authenticated' ? (
            <Button
              variant="outline"
              size="sm"
              disabled={githubTerminalOpen}
              onClick={() => setOpenTerminal('auth')}
            >
              <Terminal className="size-3.5" />
              {githubTerminalOpen
                ? t('auto.components.onboarding.IntegrationsStep.0b4a7d23ab', 'Signing in')
                : t('auto.components.onboarding.IntegrationsStep.d6e5dba05a', 'Sign in')}
            </Button>
          ) : null}
          {state !== 'connected' ? (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => void refreshPreflightStatus({ force: true, wakeWslDistro: true })}
            >
              {t('auto.components.onboarding.IntegrationsStep.80e3ce0bc9', 'Re-check')}
            </Button>
          ) : null}
        </div>
      </div>
      {showInstallPreview ? (
        <div className="flex flex-wrap items-center gap-2 border-t border-dashed border-border bg-muted/40 px-4 py-2.5 text-xs text-muted-foreground sm:px-5">
          <code className="min-w-0 flex-1 basis-full break-all rounded-md sm:basis-0 sm:truncate border border-border bg-background px-2 py-1 font-mono text-foreground">
            {installPlan.command}
          </code>
          <span className="shrink-0">
            {installPlan.target === 'windows'
              ? t('components.onboarding.integrations.github.runsInWindows', 'Runs with winget')
              : installPlan.target === 'wsl'
                ? t('components.onboarding.integrations.github.runsInWsl', 'Runs inside WSL')
                : t(
                    'components.onboarding.integrations.github.runsInUnix',
                    'Runs with Homebrew or your package manager'
                  )}
          </span>
        </div>
      ) : null}
      {openTerminal === 'install' && state !== 'connected' && state !== 'not-authenticated' ? (
        <div className={cn(compact ? 'px-4 pb-4' : 'px-5 pb-5')}>
          <OnboardingInlineCommandTerminal
            command={installPlan.command}
            shellOverride={installPlan.shellOverride}
            onCommandFinished={handleInstallFinished}
            title={t(
              'components.onboarding.integrations.github.installTitle',
              'Install GitHub CLI'
            )}
            ariaLabel={t(
              'components.onboarding.integrations.github.installAriaLabel',
              'GitHub CLI install command'
            )}
            description={
              installPlan.target === 'windows'
                ? t(
                    'components.onboarding.integrations.github.installWindowsDescription',
                    'Press Enter to install gh with winget. Topo re-checks GitHub when it finishes.'
                  )
                : installPlan.target === 'wsl'
                  ? t(
                      'components.onboarding.integrations.github.installWslDescription',
                      'Press Enter to install gh inside WSL. It may ask for your sudo password; Topo re-checks GitHub when it finishes.'
                    )
                  : t(
                      'components.onboarding.integrations.github.installUnixDescription',
                      'Press Enter to install gh with Homebrew or your package manager. It may ask for your password; Topo re-checks GitHub when it finishes.'
                    )
            }
          />
        </div>
      ) : null}
      <Collapse open={state === 'not-authenticated' && githubTerminalOpen}>
        <div className={cn(compact ? 'px-4 pb-4' : 'px-5 pb-5')}>
          <OnboardingInlineCommandTerminal
            command="gh auth login"
            title={t('auto.components.onboarding.IntegrationsStep.6d469169f2', 'GitHub setup')}
            ariaLabel={t(
              'auto.components.onboarding.IntegrationsStep.f9d2e12d17',
              'GitHub sign in command'
            )}
            description={t(
              'auto.components.onboarding.IntegrationsStep.af69f42372',
              'Press Enter to run GitHub CLI auth. Re-check GitHub after the browser or device flow finishes.'
            )}
          />
        </div>
      </Collapse>
    </div>
  )
}

export function LinearRow(props: { compact?: boolean } = {}): React.JSX.Element {
  const t = useTranslate()
  const { compact = false } = props
  const linearStatus = useAppStoreKey('linearStatus')
  const checkLinearConnection = appStoreActions.checkLinearConnection

  const [dialogOpen, setDialogOpen] = useState(false)

  const linearConnected = hasUsableLinearAccess(linearStatus)
  const workspaceCount = linearStatus.workspaces?.length ?? (linearConnected ? 1 : 0)

  return (
    <>
      <div className="rounded-xl border border-border bg-muted/20">
        <div className={cn(compact ? 'flex flex-col gap-3 p-4' : 'flex items-start gap-4 p-5')}>
          <div className={cn('flex items-start gap-3', compact ? '' : 'gap-4 flex-1 min-w-0')}>
            <div className="flex size-10 shrink-0 items-center justify-center rounded-lg border border-border bg-background text-foreground">
              <LinearIcon className="size-5" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-[15px] font-semibold leading-tight text-foreground">
                  {t('auto.components.onboarding.IntegrationsStep.27743304b1', 'Linear')}
                </h3>
                {linearConnected ? (
                  <IntegrationStatusPill tone="connected">
                    {t('auto.components.onboarding.IntegrationsStep.c91a5782f1', 'Connected')}
                  </IntegrationStatusPill>
                ) : null}
              </div>
              <p className="mt-1 text-[13px] leading-relaxed text-muted-foreground">
                {linearConnected
                  ? workspaceCount === 1
                    ? t(
                        'auto.components.onboarding.IntegrationsStep.linearWorkspacesLinkedSingular',
                        '{{count}} workspace linked. Add another workspace or replace a restricted key any time.',
                        { count: workspaceCount }
                      )
                    : t(
                        'auto.components.onboarding.IntegrationsStep.linearWorkspacesLinkedPlural',
                        '{{count}} workspaces linked. Add another workspace or replace a restricted key any time.',
                        { count: workspaceCount }
                      )
                  : t(
                      'auto.components.onboarding.IntegrationsStep.4983ae7433',
                      'Add Linear access with a Personal API key. Full-access keys can show every team the key owner can access.'
                    )}
              </p>
            </div>
          </div>
          <div className={cn('flex items-center gap-2', compact ? 'flex-wrap' : 'shrink-0')}>
            {linearConnected ? (
              <Button variant="outline" size="sm" onClick={() => setDialogOpen(true)}>
                {t(
                  'auto.components.onboarding.IntegrationsStep.dd9c186a8b',
                  'Add workspace access'
                )}
              </Button>
            ) : (
              <Button size="sm" onClick={() => setDialogOpen(true)}>
                {t('auto.components.onboarding.IntegrationsStep.04ef416712', 'Add Linear access')}
              </Button>
            )}
            {!linearConnected ? (
              <Button variant="ghost" size="sm" onClick={() => void checkLinearConnection(true)}>
                {t('auto.components.onboarding.IntegrationsStep.80e3ce0bc9', 'Re-check')}
              </Button>
            ) : null}
          </div>
        </div>
      </div>

      <LinearApiKeyDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        overlayClassName="z-[110]"
        contentClassName="z-[120]"
        connectLabel={t(
          'auto.components.onboarding.IntegrationsStep.04ef416712',
          'Add Linear access'
        )}
      />
    </>
  )
}

const CAPABILITIES = [
  {
    key: 'components.onboarding.integrations.capabilities.startWorkspaceFromIssue',
    fallback:
      'Start a workspace from any GitHub issue or pull request, prefilled with its title and context'
  },
  {
    key: 'components.onboarding.integrations.capabilities.browseIssues',
    fallback: 'Browse GitHub issues and pull requests in the Tasks view without leaving Topo'
  },
  {
    key: 'components.onboarding.integrations.capabilities.reviewStatus',
    fallback: 'See issue state, review status, and CI checks on every worktree'
  },
  {
    key: 'components.onboarding.integrations.capabilities.managePullRequests',
    fallback: 'Read, comment on, and merge pull requests without leaving Topo'
  }
] as const

export function IntegrationsStep(): React.JSX.Element {
  const t = useTranslate()
  const refreshPreflightStatus = appStoreActions.refreshPreflightStatus

  useEffect(() => {
    void refreshPreflightStatus()
  }, [refreshPreflightStatus])

  return (
    <div className="space-y-5">
      <ul className="grid gap-2 text-[13px] leading-snug text-muted-foreground sm:grid-cols-2">
        {CAPABILITIES.map(({ key, fallback }) => (
          <li key={key} className="flex gap-2.5 rounded-lg bg-muted/50 px-3 py-2.5">
            <Check className="mt-px size-3.5 shrink-0 text-foreground/70" aria-hidden />
            <span>{t(key, fallback)}</span>
          </li>
        ))}
      </ul>

      <div className="space-y-3">
        <GitHubRow />
        <div className="mt-4 rounded-xl border border-dashed border-border px-4 py-3 sm:px-5">
          <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
            <span className="text-[14px] font-medium text-foreground/70">
              {t('auto.components.onboarding.IntegrationsStep.3a3e360289', 'More task sources')}
            </span>
            <span className="text-[13px] leading-relaxed text-muted-foreground">
              {t(
                'auto.components.onboarding.IntegrationsStep.277f30eb34',
                'Linear, GitLab, Bitbucket, Azure DevOps, Gitea, and Jira live in Settings > Integrations.'
              )}
            </span>
          </div>
        </div>
      </div>
    </div>
  )
}
