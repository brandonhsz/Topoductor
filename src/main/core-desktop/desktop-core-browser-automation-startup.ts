import { randomUUID } from 'node:crypto'
import { sweepOrphanedAgentBrowserSessionsIfPresent } from '../browser/agent-browser/helper-process/sweep-orphaned-sessions'
import type { DesktopCore } from './desktop-core'
import type { TopoRuntimeService } from '../runtime/topo-runtime'
import type { RpcDispatcher } from '../runtime/rpc/dispatcher'
import {
  DESKTOP_RPC_CALLER,
  LOCAL_CLI_RPC_CALLER,
  UNCONFIRMED_AGENT_RPC_CALLER
} from '../runtime/rpc/callers/rpc-caller-identity'
import { BrowserExpectedUrlMismatch } from '../../shared/browser/client-hosting/browser-expected-url'
import { BrowserClientPageCommandError } from '../browser/client-pages/execution/browser-client-page-command-failure'
import type { DesktopCoreNative } from './desktop-core-composition'

// Split out of desktop-core-composition.ts to keep that file under the line ratchet.

export function startBrowserAutomation(
  core: DesktopCore,
  runtime: TopoRuntimeService,
  native: DesktopCoreNative,
  userDataPath: string
): void {
  runtime.parts.browser.setAgentBrowserBridgeLoader(() =>
    native.createAgentBrowserBridge((worktreeId) =>
      runtime.parts.tabs.notifyMobileSessionTabsChanged(worktreeId)
    )
  )
  // Reclaim browser daemons orphaned by prior crashes/SIGKILL without loading the bridge when empty.
  void sweepOrphanedAgentBrowserSessionsIfPresent(userDataPath, () =>
    runtime.parts.browser.ensureAgentBrowserBridge()
  )
  let dispatcherPromise: Promise<RpcDispatcher> | null = null
  const getDispatcher = (): Promise<RpcDispatcher> => {
    if (!dispatcherPromise) {
      dispatcherPromise = Promise.all([
        import('../runtime/rpc/dispatcher'),
        import('../runtime/rpc/methods/eager-rpc-method-registry')
      ])
        .then(
          ([{ RpcDispatcher: Ctor }, { DEFAULT_RPC_DISPATCH_CONFIG }]) =>
            new Ctor({ runtime, ...DEFAULT_RPC_DISPATCH_CONFIG })
        )
        .catch((error) => {
          dispatcherPromise = null
          throw error
        })
    }
    return dispatcherPromise
  }
  native.configureBrowserAutomation(async (method, params, agent, signal, beforeInvoke) => {
    let guardError: unknown = null
    const runGuard = (): void => {
      try {
        if (signal.aborted) {
          throw new BrowserClientPageCommandError('browser_client_page_command_aborted')
        }
        beforeInvoke?.()
      } catch (error) {
        guardError = error
        throw error
      }
    }
    runGuard()
    const dispatcher = await getDispatcher()
    runGuard()
    const response = await dispatcher.dispatch(
      { id: randomUUID(), authToken: 'local-browser-client-automation', method, params },
      // Why: the cursor, glow and tab badge key off an agent caller; relayed people are not one.
      {
        signal,
        caller:
          agent === undefined
            ? UNCONFIRMED_AGENT_RPC_CALLER
            : agent
              ? LOCAL_CLI_RPC_CALLER
              : DESKTOP_RPC_CALLER,
        beforeInvoke: runGuard
      }
    )
    if (guardError !== null) {
      throw guardError
    }
    if (!response.ok) {
      const mismatch = BrowserExpectedUrlMismatch.safeParse(response.error.data)
      throw new BrowserClientPageCommandError(response.error.code, {
        expectedUrlMismatch: mismatch.success ? mismatch.data : undefined,
        detail: response.error.message
      })
    }
    return response.result
  })
  // Only Topo-managed emulator helpers belong to workspaces; external serve-sim stays independent. macOS capability gates live in CLI/runtime.
  runtime.parts.browser.setEmulatorBridgeLoader(async () => {
    const { EmulatorBridge } = await import('../emulator/emulator-bridge')
    const bridge = new EmulatorBridge()
    core.emulatorBridge = bridge
    return bridge
  })
}
