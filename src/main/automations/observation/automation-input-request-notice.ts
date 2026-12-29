import type { AutomationRun } from '../../../shared/automations/history/automation-run'
import { chatPaneKey } from '../../../shared/agent-session/view/structured-agent-session-projection'
import type { MobileNotificationDispatchEvent } from '#shared/notifications/mobile-notification-events'
import {
  getRuntimeDesktopSurface,
  type RuntimeDesktopSurface
} from '../../runtime/construction/runtime-desktop-surface'

type Translate = (key: string, fallback: string) => string

export type AutomationInputRequestNoticeDeps = {
  surface: Pick<RuntimeDesktopSurface, 'showNotification' | 'translateNotification'>
  dispatchMobileNotification: (event: MobileNotificationDispatchEvent) => void
  now: () => number
}

export function runtimeInputNoticeDeps(runtime: {
  parts: {
    events: {
      mobileNotifications: { dispatch: (event: MobileNotificationDispatchEvent) => void }
    }
  }
}): AutomationInputRequestNoticeDeps {
  return {
    surface: getRuntimeDesktopSurface(),
    dispatchMobileNotification: (event) => runtime.parts.events.mobileNotifications.dispatch(event),
    now: Date.now
  }
}

/** The pane a tap opens: the run's chat tab or its terminal pane. */
function automationRunPaneKey(run: AutomationRun): string | undefined {
  if (run.sessionKind === 'chat' && run.chatSessionId) {
    return chatPaneKey(run.chatSessionId)
  }
  return run.terminalPaneKey ?? undefined
}

function noticeBody(run: AutomationRun, translate: Translate): string {
  const wait = run.waitingForInput
  if (wait?.detail) {
    return wait.detail
  }
  switch (wait?.kind) {
    case 'question':
      return translate('notifications.automationInput.question', 'The agent asked a question.')
    case 'approval':
      return translate('notifications.automationInput.approval', 'The agent needs an approval.')
    case 'hooks_review':
      return translate(
        'notifications.automationInput.hooksReview',
        'The agent is waiting for a hooks review.'
      )
    case 'prompt':
    case 'workflow_approval':
    case undefined:
      break
  }
  // Also covers a kind a newer host sends.
  return translate('notifications.automationInput.prompt', 'The agent is waiting for you.')
}

/** Desktop + phone alert that an automation run is blocked on the user; taps open its session. */
export function notifyAutomationNeedsInput(
  deps: AutomationInputRequestNoticeDeps,
  run: AutomationRun,
  automationName: string
): void {
  const translate: Translate = deps.surface.translateNotification ?? ((_key, fallback) => fallback)
  const title = translate(
    'notifications.automationInput.title',
    'Automation {{name}} needs your input'
  ).replace('{{name}}', automationName)
  const body = noticeBody(run, translate)
  const worktreeId = run.workspaceId ?? undefined
  const paneKey = automationRunPaneKey(run)
  const notificationId = `automation-input:${run.id}:${run.waitingForInput?.since ?? 0}`
  try {
    deps.surface.showNotification({
      title,
      body,
      ...(worktreeId
        ? {
            target: {
              worktreeId,
              ...(paneKey ? { paneKey } : {}),
              surface: run.sessionKind === 'chat' ? 'agent-session' : 'terminal'
            }
          }
        : {})
    })
  } catch (error) {
    // Headless hosts still reach the user's phones.
    console.warn('[automations] could not show an input-needed notification:', error)
  }
  deps.dispatchMobileNotification({
    type: 'notification',
    emittedAt: deps.now(),
    source: 'agent-task-complete',
    // Phones file this with the other "needs input" alerts.
    agentState: 'waiting',
    title,
    body,
    ...(worktreeId ? { worktreeId } : {}),
    ...(paneKey ? { paneKey } : {}),
    notificationId,
    attentionKey: notificationId
  })
}

/** The watcher's waiting hook: alert the user; a hooks review also closes earlier stuck run tabs. */
export function runtimeRunWaitingForInputHandler(
  runtime: Parameters<typeof runtimeInputNoticeDeps>[0],
  sweepHookReviews: (run: AutomationRun) => void
): (run: AutomationRun, automation: { name: string } | null) => void {
  return (run, automation) => {
    notifyAutomationNeedsInput(runtimeInputNoticeDeps(runtime), run, automation?.name ?? run.title)
    if (run.waitingForInput?.kind === 'hooks_review') {
      sweepHookReviews(run)
    }
  }
}
