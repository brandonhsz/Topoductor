import type { AgentProviderSessionMetadata } from '../../../../shared/agent-session/lifecycle/agent-session-resume'
import type { RuntimePtyController } from '../../../runtime/terminal/lifecycle/runtime-pty-controller-contract'

/** A Restart whose running Codex was seen holding its thread's writer lock, waiting for its exit. */
export type WindowsCodexPaneMove = {
  ptyId: string
  threadId: string
  /** Arms the replacement's account once the old Codex's exit is certified; null leaves its own. */
  finish: (exited: boolean) => Promise<{ release: () => void } | null>
}

/** Resolves before anything stops: null when the move cannot be proven safe. */
export async function startWindowsCodexPaneMove(
  prepare: NonNullable<RuntimePtyController['prepareCodexAccountRestart']>,
  args: { paneKey: string; ptyId: string; providerSession: AgentProviderSessionMetadata }
): Promise<WindowsCodexPaneMove | null> {
  const proven = Promise.withResolvers<boolean>()
  const exit = Promise.withResolvers<boolean>()
  let stopped = false
  const prepared = prepare({
    paneKey: args.paneKey,
    replacesPtyId: args.ptyId,
    resumeProviderSession: args.providerSession,
    // The start builds the real command; this only names the resume it will run.
    command: `codex resume ${args.providerSession.id}`,
    // The layout write stops the terminal itself, so this step waits for that stop.
    stop: async () => {
      proven.resolve(true)
      stopped = await exit.promise
      if (!stopped) {
        throw new Error('terminal_exit_unproven')
      }
    },
    hasStopResult: () => stopped
  }).catch(() => null)
  void prepared.then(() => proven.resolve(false))
  if (!(await proven.promise)) {
    return null
  }
  return {
    ptyId: args.ptyId,
    threadId: args.providerSession.id,
    finish: (exited) => {
      exit.resolve(exited)
      return prepared
    }
  }
}
