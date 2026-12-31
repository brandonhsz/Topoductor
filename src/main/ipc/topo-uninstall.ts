import { runKeyedSerializedOperation } from '#shared/concurrency/keyed-serialized-operations'
import { randomUUID } from 'node:crypto'
import { homedir } from 'node:os'
import type { IpcHandleRegistrar } from './lazy-ipc-handle-group'
import {
  TOPO_UNINSTALL_STEPS,
  type TopoUninstallCommitPlanResult,
  type TopoUninstallFinishAction,
  type TopoUninstallPlan,
  type TopoUninstallRunStepArgs
} from '#shared/uninstall/topo-uninstall-types'
import { disableHooksForUninstall } from '../agent-hooks/installation/agent-hook-uninstall'
import type { Store } from '../persistence/loading-store/store'
import { isHostUninstallFenced } from '../host/host-shutdown-state'
import type { TopoInstallIdentity } from '../uninstall/topo-install-identity'
import { runTopoUninstallStep } from '../uninstall/topo-uninstall-cleanup'
import {
  commitTopoUninstall,
  prepareUninstallQuit,
  previewUninstall,
  runConfirmedTerminalStep,
  type UninstallHost,
  type UninstallPreview,
  type UninstallResult
} from '../uninstall/topo-uninstall-execution'
import {
  listTopoUninstallSshHosts,
  removeTopoUninstallSshHostHooks
} from '../uninstall/topo-uninstall-ssh-hosts'
import {
  reconcileUninstallDaemonExits,
  stopTerminalDaemonsForUninstall
} from '../daemon/providers/lifecycle/daemon-uninstall-shutdown'
import {
  isLocalTerminalDaemonLive,
  isTerminalDaemonTargetListed,
  listLocalTerminalDaemonTargets
} from '../daemon/launch/local-terminal-daemon-stop'

export type UninstallDesktop = Pick<UninstallHost, 'getCliStatus' | 'removeCli'> & {
  identity(): Promise<TopoInstallIdentity>
  reveal(path: string): void | Promise<void>
  openWindowsUninstaller(path: string | null): Promise<void>
  quit(): void | Promise<void>
}

function createHost(
  desktop: UninstallDesktop,
  userDataPath: string,
  store: Store,
  pendingExits: Set<string>,
  identity: TopoInstallIdentity,
  targets: readonly string[] = []
): UninstallHost {
  return {
    platform: process.platform,
    homeDir: homedir(),
    userDataPath,
    uid: process.getuid?.() ?? 0,
    identity,
    disableAgentStatusHooks: () => disableHooksForUninstall(store),
    launchSettings: store.getSettings(),
    getCliStatus: desktop.getCliStatus,
    removeCli: desktop.removeCli,
    listHosts: () => listTopoUninstallSshHosts(userDataPath),
    removeHostHooks: (hostId) => removeTopoUninstallSshHostHooks(userDataPath, hostId),
    listTerminalDaemonTargets: () => listLocalTerminalDaemonTargets(userDataPath),
    isTerminalDaemonLive: () => isLocalTerminalDaemonLive(userDataPath),
    stopTerminalDaemon: () => stopTerminalDaemonsForUninstall(userDataPath, targets, pendingExits)
  }
}

export function registerTopoUninstallHandlers(
  store: Store,
  ipc: IpcHandleRegistrar,
  userDataPath: string,
  desktop: UninstallDesktop,
  progressTarget: (event: Electron.IpcMainInvokeEvent) => Pick<Electron.WebContents, 'send'> | null
): void {
  const previews = new Map<string, UninstallPreview>()
  const queue = new Map<string, Promise<void>>()
  const serialize = <T>(operation: () => Promise<T>) =>
    runKeyedSerializedOperation(queue, 'uninstall', operation)
  let committed: UninstallPreview | null = null
  let reconfirming: TopoUninstallPlan | null = null
  // Track draining processes across plans, never a shutdown refused for an ownership mismatch.
  const pendingExits = new Set<string>()
  const hostFor = (identity: TopoInstallIdentity, targets?: readonly string[]) =>
    createHost(desktop, userDataPath, store, pendingExits, identity, targets)
  const reconcileExits = async (listed: readonly string[]): Promise<void> => {
    for (const target of pendingExits) {
      if (!isTerminalDaemonTargetListed(target, listed)) {
        await reconcileUninstallDaemonExits([target], listed)
        pendingExits.delete(target)
      }
    }
  }
  const rememberPlan = async (preview: UninstallPreview): Promise<TopoUninstallPlan> => {
    // An inconclusive listing says nothing about pending PIDs. Finish still checks every exit.
    if (preview.plan.terminalDaemon?.state !== 'needs-user') {
      await reconcileExits(preview.targets)
    }
    const plan = { ...preview.plan, planId: randomUUID() }
    // After validation releases its temporary fence, only a started cleanup remains fenced.
    if (isHostUninstallFenced()) {
      previews.clear()
      committed = null
      reconfirming = plan
    }
    previews.set(plan.planId, { ...preview, plan })
    const oldest = previews.keys().next().value
    if (previews.size > 16 && oldest) {
      previews.delete(oldest)
    }
    return plan
  }
  const requireCommitted = (planId: string): UninstallPreview => {
    if (!committed || !planId || committed.plan.planId !== planId) {
      throw new Error('Uninstall plan expired. Refresh and confirm again.')
    }
    return committed
  }
  const recordResult = async ({
    status,
    preview
  }: UninstallResult): Promise<TopoUninstallCommitPlanResult> => {
    if (status === 'reconfirm') {
      return { status, plan: await rememberPlan(preview) }
    }
    previews.clear()
    reconfirming = null
    committed = preview
    return { status, plan: preview.plan }
  }

  ipc.handle('topoUninstall:getPlan', () =>
    serialize(async () => {
      if (committed) {
        return { ...committed.plan, completed: true }
      }
      if (reconfirming) {
        return reconfirming
      }
      const identity = await desktop.identity()
      return rememberPlan(await previewUninstall(hostFor(identity)))
    })
  )

  ipc.handle('topoUninstall:commitPlan', (event, planId: string) =>
    serialize(async () => {
      const approved = previews.get(planId)
      if (!approved) {
        throw new Error('Uninstall plan expired. Refresh and confirm again.')
      }
      const host = hostFor(approved.plan, approved.targets)
      const result = await commitTopoUninstall(approved, host, (plan, step) => {
        try {
          progressTarget(event)?.send('topoUninstall:progress', plan, step)
        } catch {
          // The originating window can close while cleanup continues.
        }
      })
      const recorded = await recordResult(result)
      previews.delete(planId)
      return recorded
    })
  )

  ipc.handle(
    'topoUninstall:runStep',
    (_event, args: TopoUninstallRunStepArgs & { planId: string }) =>
      serialize(async () => {
        if (!TOPO_UNINSTALL_STEPS.includes(args?.step)) {
          throw new Error(`Unknown uninstall step: ${String(args?.step)}`)
        }
        const approved = requireCommitted(args.planId)
        const host = hostFor(approved.plan, approved.targets)
        if (args.step === 'terminal-daemon') {
          const result = await runConfirmedTerminalStep(approved, host)
          if (!result.preview.plan.terminalDaemon) {
            await reconcileExits([])
          }
          return recordResult(result)
        }
        const only = Array.isArray(args.only)
          ? args.only.filter((id): id is string => typeof id === 'string')
          : undefined
        let plan = await runTopoUninstallStep(approved.plan, args.step, host, only)
        if (
          args.step === 'agent-hooks' &&
          plan.agents.every((agent) => agent.state === 'removed')
        ) {
          plan = await runTopoUninstallStep(plan, 'hook-scripts', host)
        }
        return recordResult({ status: 'committed', preview: { ...approved, plan } })
      })
  )

  ipc.handle('topoUninstall:finish', (_event, action: TopoUninstallFinishAction, planId: string) =>
    serialize(async (): Promise<TopoUninstallPlan | null> => {
      const approved = requireCommitted(planId)
      const { plan } = approved
      if (action === 'reveal-app') {
        if (plan.appPath) {
          await desktop.reveal(plan.appPath)
        }
        return null
      }
      if (action === 'open-windows-uninstaller' || action === 'quit') {
        const host = hostFor(plan)
        const result = await prepareUninstallQuit(approved, host)
        if (result.preview.plan.terminalDaemon) {
          return (await recordResult(result)).plan
        }
        await reconcileExits([])
        if (action === 'open-windows-uninstaller') {
          await desktop.openWindowsUninstaller(plan.appPath)
        }
        await desktop.quit()
      }
      return null
    })
  )
}
