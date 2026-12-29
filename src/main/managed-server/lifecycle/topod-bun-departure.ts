/** Moves an SSH host off a Bun server that keeps dying or stopped answering, onto the Node slot installed beside it. */
import {
  topodRuntimePairOf,
  topodSlotToRun
} from '../../../shared/remote-runtime/topod-distribution/topod-runtime-fallback'
import { quotePosixShell } from '../../../shared/shell/launch/shell-argument-quoting'
import { execCommand } from '../../ssh/remote-exec/remote-exec-command'
import { readTopodActivationRecord } from '../activation/topod-activation-record-store'
import { readTopodActivationTransaction } from '../activation/topod-activation-transaction-store'
import {
  topodSlotDir,
  slotProvenStopped,
  type TopodSlotOptions
} from '../activation/topod-recovery-slot'
import { stopTopodSlotKillingStuckBun } from '../activation/topod-slot-stop'
import {
  moveTopodRecordToNode,
  noteTopodBunFailure,
  readTopodRuntimeFallbackState
} from '../activation/topod-runtime-fallback-store'
import { joinRemotePath } from '../../ssh/remote-host/ssh-remote-platform'
import { TOPOD_PID_FILENAME, TOPOD_READINESS_FILENAME } from '../install/topod-remote-host-support'
import { topodNodeSlotRuntimeCommand } from '../install/topod-remote-runtime'
import { withReclaimableTopodFence } from './topod-managed-wake'
import {
  topodStopFreedTheHost,
  type TopodStopOutcome
} from '../install/topod-remote-process-control'
import { stopNeverReadyTopodSlot } from '../activation/topod-interrupted-start'
import { findHungUnpublishedServer } from './topod-never-published-server'
import { preflightInstalledTopod } from '../install/topod-remote-preflight'

const SILENT_FOR_MS = 2 * 60_000
// The readiness wait of a launch: a slow host may still be starting it.
const MAY_STILL_START_SECONDS = 180

/**
 * True once the record names the Node slot; the ordinary wake then starts it. False leaves the host as
 * it was: a Node server, no usable partner, or a Bun server still running that nobody showed to be stuck.
 */
export async function leaveFailedBunServer(
  options: TopodSlotOptions,
  cause: { reason: string; silent: boolean }
): Promise<boolean> {
  if (options.host.os !== 'linux') {
    return false
  }
  const { active } = await readTopodActivationRecord(options)
  const state = active ? await readTopodRuntimeFallbackState(options) : null
  const pair = state && topodRuntimePairOf(state, active)
  if (!pair) {
    return false
  }
  const bunDir = topodSlotDir(options, pair.bun)
  const nodeDir = topodSlotDir(options, pair.node)
  // Proved again now: this host may have changed since the pair was installed.
  await preflightInstalledTopod({
    ...options,
    remoteInstallDir: nodeDir,
    fullVersion: pair.node,
    expectedRuntimeIdentity: { runtime: 'node', runtimeVersion: '*' }
  })
  const stopStuck = cause.silent ? await stopOfStuckBunServer(options, bunDir, nodeDir) : null
  if (cause.silent && !stopStuck) {
    return false
  }
  return withReclaimableTopodFence(
    options,
    async () => {
      if (
        (await readTopodActivationRecord(options)).active !== pair.bun ||
        (await readTopodActivationTransaction(options))
      ) {
        return false
      }
      const stopped = stopStuck
        ? topodStopFreedTheHost(await stopStuck())
        : await slotProvenStopped(options, bunDir, [nodeDir])
      if (!stopped) {
        return false
      }
      const noted = await noteTopodBunFailure(
        options,
        pair.bun,
        { kind: 'conclusive', reason: cause.reason },
        (error) => console.warn('[topod] Could not save the host runtime choice:', error)
      )
      if (!noted || topodSlotToRun(noted.state, pair.bun) !== pair.node) {
        return false
      }
      return (await moveTopodRecordToNode(options, noted.state, pair.bun)) !== null
    },
    () => false
  )
}

/** Asked on the host itself, so a slow or broken tunnel never counts as a stuck server; nor does a paused one.
 *  Silence counts only at the port it published itself: `options.port` may be one it never served. */
async function stopOfStuckBunServer(
  options: TopodSlotOptions,
  bunDir: string,
  nodeDir: string
): Promise<(() => Promise<TopodStopOutcome>) | null> {
  const script = [
    `const http = require('node:http'); const fs = require('node:fs');`,
    `const until = Date.now() + ${SILENT_FOR_MS};`,
    `const done = (word) => { console.log(word); process.exit(0); };`,
    `const pid = fs.readFileSync(process.argv[1], 'utf8').trim();`,
    `const ownPort = () => { try { for (const line of fs.readFileSync(process.argv[2], 'utf8').split(String.fromCharCode(10))) {`,
    `try { const ready = JSON.parse(line); if (ready.type === 'topo_server_ready') return String(ready.health.pid) === pid ? Number(new URL(ready.boundEndpoint).port) : 0; } catch {} } } catch {} return 0; };`,
    `const port = ownPort(); if (!port) done('NO PORT');`,
    `const stuck = () => { try { const stat = fs.readFileSync('/proc/' + pid + '/stat', 'utf8').replace(/^.*[)] /su, '').split(' ');`,
    `return !'TtZX'.includes(stat[0]) && Number(fs.readFileSync('/proc/uptime', 'utf8').split(' ')[0]) - stat[19] / 100 >= ${MAY_STILL_START_SECONDS}; } catch { return false; } };`,
    `const ask = () => { if (!stuck()) done('OTHER');`,
    `const request = http.get({ host: '127.0.0.1', port, timeout: 15000 }, () => done('ANSWERED'));`,
    `request.on('timeout', () => request.destroy(new Error('silent')));`,
    `request.on('error', () => Date.now() >= until ? done(stuck() ? 'SILENT ' + pid : 'OTHER') : setTimeout(ask, 1000)); };`,
    `ask();`
  ].join(' ')
  const files = [TOPOD_PID_FILENAME, TOPOD_READINESS_FILENAME]
    .map((name) => quotePosixShell(joinRemotePath(options.host, bunDir, name)))
    .join(' ')
  const output = await execCommand(
    options.conn,
    `${topodNodeSlotRuntimeCommand(options.host, nodeDir)}"$topod_runtime" -e ${quotePosixShell(script)} ${files}`,
    { signal: options.signal, timeoutMs: SILENT_FOR_MS + 45_000 }
  )
  const pid = /^SILENT (\d+)$/u.exec(output.trim())?.[1]
  if (pid) {
    return () => stopTopodSlotKillingStuckBun(options, bunDir, Number(pid))
  }
  const hung =
    output.trim() === 'NO PORT'
      ? await findHungUnpublishedServer(options, bunDir, nodeDir, MAY_STILL_START_SECONDS)
      : null
  return hung && (() => stopNeverReadyTopodSlot(options, bunDir, hung))
}
