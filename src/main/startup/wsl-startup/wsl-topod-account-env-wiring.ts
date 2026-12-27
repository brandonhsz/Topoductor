import { BrowserWindow } from 'electron'
import { withClaudeProfileTerminalEnv } from '../../claude-accounts/profiles/routing/claude-profile-installed-router'
import { getSelectedClaudeAccountIdForTarget } from '../../claude-accounts/selection/runtime-selection'
import { getSelectedCodexAccountIdForTarget } from '../../codex-accounts/account-management/runtime-selection'
import type { Store } from '../../persistence/loading-store/store'
import { assertWslUncPathRunning } from '../../wsl/filesystem/wsl-unc-access-gate'
import { installWslTopodAccountEnvDependencies } from '../../wsl/topod/wsl-topod-account-env'
import {
  WSL_TOPOD_ACCOUNT_NOT_APPLIED_CHANNEL,
  type WslTopodAccountNotAppliedEvent
} from '../../../shared/remote-runtime/wsl-hosts/wsl-topod-account-notice'
import { mainProcessState as state } from '../main-process-state'

/** Calls `send` once per distro (case-insensitive) for the life of this process. */
export function oncePerDistro(send: (distro: string) => void): (distro: string) => void {
  const sent = new Set<string>()
  return (distro) => {
    const key = distro.trim().toLowerCase()
    if (sent.has(key)) {
      return
    }
    sent.add(key)
    send(distro)
  }
}

function broadcastAccountNotApplied(distro: string): void {
  const event: WslTopodAccountNotAppliedEvent = { distro }
  for (const window of BrowserWindow.getAllWindows()) {
    if (window.isDestroyed()) {
      continue
    }
    try {
      window.webContents.send(WSL_TOPOD_ACCOUNT_NOT_APPLIED_CHANNEL, event)
    } catch {
      // A renderer can disappear between isDestroyed() and send().
    }
  }
}

export function installWslTopodAccountShim(store: Pick<Store, 'getSettings'>): void {
  installWslTopodAccountEnvDependencies({
    prepareClaudeLaunch: (target, purpose) => {
      const auth = state.core.claudeRuntimeAuth
      if (!auth) {
        throw new Error('Claude account service is not initialized')
      }
      return auth.prepareForClaudeLaunch(target, purpose)
    },
    claudeTerminalEnv: (target) => withClaudeProfileTerminalEnv({}, target),
    prepareCodexHome: async (target, purpose) => {
      const runtimeHome = state.core.codexRuntimeHome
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
