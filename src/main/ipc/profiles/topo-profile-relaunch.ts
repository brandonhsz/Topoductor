import { BrowserWindow, dialog, type WebContents } from 'electron'
import { relaunchApp, type AppRelaunchReason } from '../../startup/quit/app-relaunch'
import { quitProcess } from '../../startup/quit/process-quit-request'
import { translateMain } from '../../i18n/main-i18n'
import type { TopoProfileAppExit } from '#shared/topo-profiles/topo-profiles'

export type ProfileRelaunchReason = Extract<AppRelaunchReason, `profile-${string}`>

export type ProfileReopenNotice = 'profile-switched' | 'project-moved'

async function showReopenTopoNotice(
  sender: WebContents,
  notice: ProfileReopenNotice
): Promise<void> {
  const window = sender.isDestroyed() ? null : BrowserWindow.fromWebContents(sender)
  // Skip headless and hidden windows so the notice cannot hold the quit open unseen.
  if (!window?.isVisible()) {
    return
  }
  const title =
    notice === 'profile-switched'
      ? translateMain('topoProfiles.reopenNotice.switchedTitle', 'Profile switched')
      : translateMain('topoProfiles.reopenNotice.movedTitle', 'Project moved')
  await dialog.showMessageBox(window, {
    type: 'info',
    buttons: [translateMain('topoProfiles.reopenNotice.okButton', 'OK')],
    defaultId: 0,
    title,
    message: title,
    detail: translateMain('topoProfiles.reopenNotice.detail', 'Reopen Topo to finish.')
  })
}

/** Pass reopenNotice only when the change committed; a failed relaunch then tells the user to reopen Topo. */
export function scheduleProfileRelaunch(
  reason: ProfileRelaunchReason,
  sender: WebContents | null,
  reopenNotice?: ProfileReopenNotice,
  register: (reason: ProfileRelaunchReason) => void = relaunchApp
): TopoProfileAppExit {
  if (sender && !sender.isDestroyed()) {
    sender.send('app:restart-committed')
  }
  // Normal quit preserves renderer scrollback, PTY teardown, stats flush and final daemon checkpoints.
  const scheduleQuit = (): void => {
    setTimeout(quitProcess, 150)
  }
  try {
    register(reason)
  } catch {
    // The profile change cannot be undone, so Topo still quits; relaunchApp recorded the failure.
    if (sender && reopenNotice) {
      void showReopenTopoNotice(sender, reopenNotice)
        .catch(() => {})
        .then(scheduleQuit)
    } else {
      scheduleQuit()
    }
    return 'relaunch-failed'
  }
  scheduleQuit()
  return 'relaunching'
}
