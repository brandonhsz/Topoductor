import { SessionShellReadyBarrier } from './session-shell-ready-barrier'
import { SessionOutputPlane } from './session-output-plane'
import { TerminalShellRecoveryBarrier } from '../shell-readiness/terminal-shell-recovery-barrier'
import { release } from 'node:os'
import type { SessionOptions } from './session-options'
import { windowsPtyForOwnerBackend } from '../../../shared/xterm-conpty-options'
import { createWslGuestRootObserver } from '../../../shared/wsl-guest-root-marker'
import { agentSuppressesOscColorQueryReplies } from '../../../shared/agent-launch/catalog/tui-agent-config'
import { PtyStartupIngress } from '../../../shared/terminal/pty/ingress/pty-startup-ingress'

/** Couple barrier emissions and snapshot ownership so neither can lag the output plane. */
export function createSessionOutputPipeline(opts: SessionOptions, isAlive: () => boolean) {
  const { subprocess } = opts
  let barrier: TerminalShellRecoveryBarrier | null = null
  const output = new SessionOutputPlane({
    cols: opts.cols,
    rows: opts.rows,
    scrollback: opts.scrollback,
    wslDistro: opts.wslDistro,
    historySeedChunks: opts.historySeedChunks,
    windowsPty: windowsPtyForOwnerBackend(opts.ownerBackend, release()),
    getTerminalOwner: () => barrier?.getOwner()
  })
  const recoveryBarrier = new TerminalShellRecoveryBarrier({
    confirmShellForeground: async () => (await subprocess.confirmShellForeground?.()) ?? false,
    release: (emission) => output.emit(emission),
    isAlive
  })
  barrier = recoveryBarrier
  const startupIngress = new PtyStartupIngress({
    ...(opts.startupIngress ? { intent: opts.startupIngress } : {}),
    suppressColorQueryReplies: agentSuppressesOscColorQueryReplies(opts.launchAgent),
    ...(opts.ownerBackend ? { ownerBackend: opts.ownerBackend } : {}),
    readForegroundGroup: subprocess.readForegroundGroup,
    write: (data) => subprocess.write(data),
    onEmission: (emission) => recoveryBarrier.accept(emission)
  })
  return { output, recoveryBarrier, startupIngress }
}

export function createSessionShellReady(
  opts: SessionOptions,
  output: SessionOutputPlane,
  acceptStartupIngress: (data: string) => void
): SessionShellReadyBarrier {
  const observeRoot = opts.onWslGuestRoot && createWslGuestRootObserver(opts.onWslGuestRoot)
  return new SessionShellReadyBarrier({
    sessionId: opts.sessionId,
    subprocess: opts.subprocess,
    responderParser: output.responderParser,
    shellReadySupported: opts.shellReadySupported,
    ...(opts.reportReadinessEvent ? { reportReadinessEvent: opts.reportReadinessEvent } : {}),
    shellReadyTimeoutMs: opts.shellReadyTimeoutMs,
    installDeviceAttributesFilter: () => output.installDeviceAttributesFilter(),
    releaseDeviceAttributesFilter: () => output.releaseDeviceAttributesFilter(),
    acceptStartupIngress: observeRoot
      ? (data) => {
          observeRoot(data)
          acceptStartupIngress(data)
        }
      : acceptStartupIngress
  })
}
