import { broadcastToAllWindows } from '../../host/full-window-broadcast-port'
import { withClaudeProfileTerminalEnv } from '../../claude-accounts/profiles/routing/claude-profile-installed-router'
import { getSelectedClaudeAccountIdForTarget } from '../../claude-accounts/selection/runtime-selection'
import { getSelectedCodexAccountIdForTarget } from '../../codex-accounts/account-management/runtime-selection'
import type { Store } from '../../persistence/loading-store/store'
import { assertWslUncPathRunning } from '../../wsl/filesystem/wsl-unc-access-gate'
import { installWslTopodAccountEnvDependencies } from '../../wsl/topod/wsl-topod-account-env'
import {
  oncePerDistro,
  WSL_TOPOD_ACCOUNT_NOT_APPLIED_CHANNEL,
  type WslTopodAccountNotAppliedEvent
} from '../../../shared/remote-runtime/wsl-hosts/wsl-topod-account-notice'
import type { ClaudeRuntimeAuthService } from '../../claude-accounts/runtime-auth-service'
import type { CodexRuntimeHomeService } from '../../codex-accounts/runtime-home-service'

function broadcastAccountNotApplied(distro: string): void {
  const event: WslTopodAccountNotAppliedEvent = { distro }
  broadcastToAllWindows(WSL_TOPOD_ACCOUNT_NOT_APPLIED_CHANNEL, event)
}

export function installWslTopodAccountShim(
  store: Pick<Store, 'getSettings'>,
  accounts: {
    claudeRuntimeAuth: ClaudeRuntimeAuthService | null
    codexRuntimeHome: CodexRuntimeHomeService | null
  }
): void {
  installWslTopodAccountEnvDependencies({
    prepareClaudeLaunch: (target, purpose) => {
      const auth = accounts.claudeRuntimeAuth
      if (!auth) {
        throw new Error('Claude account service is not initialized')
      }
      return auth.prepareForClaudeLaunch(target, purpose)
    },
    claudeTerminalEnv: (target) => withClaudeProfileTerminalEnv({}, target),
    prepareCodexHome: async (target, purpose) => {
      const runtimeHome = accounts.codexRuntimeHome
      if (!runtimeHome || !getSelectedCodexAccountIdForTarget(store.getSettings(), target)) {
        return null
      }
      // Do not install desktop relay hooks: WSL agent status belongs to that host's topod.
      return runtimeHome.prepareForCodexLaunchAsync(
        target,
        undefined,
        purpose === 'push'
          ? {
              requireRunning: () => assertWslUncPathRunning('', target.wslDistro, { fresh: true })
            }
          : undefined
      )
    },
    managedAccountSelected: (target) => {
      const settings = store.getSettings()
      return Boolean(
        getSelectedClaudeAccountIdForTarget(settings, target) ||
        getSelectedCodexAccountIdForTarget(settings, target)
      )
    },
    accountNotApplied: oncePerDistro(broadcastAccountNotApplied)
  })
}
