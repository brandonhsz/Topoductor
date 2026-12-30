import { isLocalExecutionHost } from '#shared/execution-host/execution-host'
import {
  indexPersistedPaneKeyPtyIds,
  resolveAgentWorkspaceExecutionHostId,
  retireRestoredStatusesWithDeadTerminals
} from '../../agent-hooks/observations/restored-status-dead-terminal-sweep'
import type { AgentHookServer } from '../../agent-hooks/server/agent-hook-server'
import type { Store } from '../../persistence/loading-store/store'
import { getPtyIdForPaneKey } from '../../pty/pane/key-state'
import type { TopoRuntimeService } from '../../runtime/topo-runtime'
import { readSystemBootId } from '../../system/system-boot'

type LocalPtyLiveness = { probePtyLiveness(ptyId: string): Promise<boolean | null> }

/** Desktop and topod alike: capture rebooted turns, then retire restored rows whose local terminals are gone. */
export async function recoverRestoredTerminals(
  runtime: TopoRuntimeService | null,
  store: Store,
  server: AgentHookServer,
  provider: LocalPtyLiveness | null | undefined
): Promise<void> {
  if (!provider) {
    return
  }
  if (runtime) {
    await scheduleRebootRecovery(runtime, store, server, provider)
  }
  const persistedPtyIdByPaneKey = indexPersistedPaneKeyPtyIds(
    store.getWorkspaceSession().terminalLayoutsByTabId ?? {}
  )
  await retireRestoredStatusesWithDeadTerminals({
    server,
    probePtyLiveness: (ptyId) => provider.probePtyLiveness(ptyId),
    isLocalExecutionHost: (worktreeId) =>
      isLocalExecutionHost(resolveAgentWorkspaceExecutionHostId(worktreeId, store)),
    getBoundPtyIdForPaneKey: getPtyIdForPaneKey,
    getPersistedPtyIdForPaneKey: (paneKey) => persistedPtyIdByPaneKey.get(paneKey)
  })
}

/** Capture before the dead-terminal sweep retires the rows. Never block startup on launches. */
async function scheduleRebootRecovery(
  runtime: TopoRuntimeService,
  store: Store,
  server: AgentHookServer,
  provider: LocalPtyLiveness
): Promise<void> {
  try {
    const boot = await readSystemBootId()
    if (!boot) {
      return
    }
    const turns = server.takeRebootedTurns(boot)
    if (turns.length && store.getSettings().nativeChatResumeWorkOnRestart) {
      const probe = (id: string) => provider.probePtyLiveness(id)
      void import('../../runtime/terminal/recovery/rebooted-terminal-turns')
        .then(({ recoverRebootedTerminalTurns }) =>
          recoverRebootedTerminalTurns({ runtime, store, probe }, turns)
        )
        .catch((error) => console.warn('[terminal] reboot recovery failed', error))
    }
  } catch (error) {
    console.warn('[terminal] reboot detection failed', error)
  }
}
