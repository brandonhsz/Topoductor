// Run the real stop and liveness scripts in /bin/sh against an incumbent that died before readiness (#52171).
import { execFileSync, spawn, spawnSync, type ChildProcess } from 'node:child_process'
import { once } from 'node:events'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type * as ExecCommandModule from '../../ssh/remote-exec/remote-exec-command'

vi.mock('../../ssh/remote-exec/remote-exec-command', async (importOriginal) => ({
  ...(await importOriginal<typeof ExecCommandModule>()),
  execCommand: async (_conn: unknown, command: string) =>
    execFileSync('/bin/sh', ['-c', String(command)], { encoding: 'utf8' })
}))

import {
  restoreAfterRejectedCandidate,
  stopTransactionIncumbent
} from './topod-transaction-incumbent'
import {
  quiesceInterruptedTopodSlot,
  slotProvenStopped,
  type TopodSlotOptions
} from './topod-recovery-slot'
import { stopTopodSlot } from './topod-slot-stop'
import { TOPOD_PID_FILENAME, TOPOD_READINESS_FILENAME } from '../install/topod-remote-host-support'
import type { TopodHostTransport } from '../install/topod-host-transport'
import { getRemoteHostPlatform } from '../../ssh/remote-host/ssh-remote-platform'
import { TOPOD_LOCK_FILE_NAME } from '../../topod/instance-lock/topod-instance-lock'
import { readWslTopodIncumbent } from '../../wsl/topod/wsl-topod-incumbent'
import { emptyTopodActivationRecord } from './topod-activation-record'
import { TOPOD_LAUNCHER_FILENAME } from '#shared/remote-runtime/topod-distribution/topod-artifacts'
import {
  topodSlotProcessCommand,
  parseTopodSlotProcess,
  stopNeverReadyTopodCommand,
  type TopodSlotProcess
} from '../install/launch/topod-never-ready-process'
import { execTopodRemote } from '../install/topod-remote-runtime-control'
import { TOPOD_FENCE_OWNER_FILENAME, runWithTopodFence } from './topod-activation-fence-scope'

const describeOnPosix = process.platform === 'win32' ? describe.skip : describe
let root = ''
let remoteDir = ''

function options(): TopodSlotOptions {
  return {
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the mocked execCommand never reads the transport.
    conn: {} as TopodHostTransport,
    host: getRemoteHostPlatform('linux-x64'),
    remoteHome: root,
    nodePath: process.execPath,
    userDataDir: join(root, '.topo'),
    bindHost: '127.0.0.1',
    port: 0
  }
}

/** A PID that named a process which has since exited, as the self-update left on the host. */
function deadPid(): string {
  const child = spawnSync(process.execPath, ['-e', 'process.stdout.write(String(process.pid))'], {
    encoding: 'utf8'
  })
  return child.stdout.trim()
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'topod-dead-incumbent-'))
  remoteDir = join(root, '.topo-remote', 'topod-0.1.0+old')
  mkdirSync(remoteDir, { recursive: true })
  mkdirSync(join(root, '.topo'), { recursive: true })
  writeFileSync(join(remoteDir, TOPOD_PID_FILENAME), `${deadPid()}\n`)
  writeFileSync(join(remoteDir, TOPOD_READINESS_FILENAME), '')
})

afterEach(() => {
  rmSync(root, { recursive: true, force: true })
})

const lockControl = () => ({ retainOnError: vi.fn(), retain: vi.fn(), recovered: vi.fn() })
const oldSlot = () => ({ version: '0.1.0+old', remoteDir, buildHash: 'unused' })

describeOnPosix('stopping an incumbent with a dead PID and zero-byte readiness', () => {
  // A wake that failed before exec removed the PID file first, so the stop finds none.
  it('counts an incumbent with no PID file as stopped once liveness and owners agree', async () => {
    unlinkSync(join(remoteDir, TOPOD_PID_FILENAME))
    expect(await stopTopodSlot(options(), remoteDir, false)).toBe('no-pid')
    expect(await stopTransactionIncumbent(options(), oldSlot(), lockControl())).toBeNull()
  })

  // SSH legacy launchers recorded a waiting shell; it can die while the runtime it started serves on.
  it('refuses a dead recorded shell whose runtime still serves and holds the lock', async () => {
    writeFileSync(
      join(remoteDir, TOPOD_READINESS_FILENAME),
      JSON.stringify({ type: 'topo_server_ready', health: { pid: process.pid } })
    )
    writeFileSync(join(root, '.topo', TOPOD_LOCK_FILE_NAME), JSON.stringify({ pid: process.pid }))
    expect(await stopTopodSlot(options(), remoteDir, false)).toBe('unknown')
    expect(await stopTransactionIncumbent(options(), oldSlot(), lockControl())).toMatchObject({
      stopMayBeUnderway: false
    })
  })

  it('refuses matching stale PID and readiness while another process owns the data root', async () => {
    const pid = Number(deadPid())
    writeFileSync(join(remoteDir, TOPOD_PID_FILENAME), String(pid))
    writeFileSync(
      join(remoteDir, TOPOD_READINESS_FILENAME),
      JSON.stringify({ type: 'topo_server_ready', health: { pid } })
    )
    writeFileSync(join(root, '.topo', TOPOD_LOCK_FILE_NAME), JSON.stringify({ pid: process.pid }))
    expect(await stopTopodSlot(options(), remoteDir, false)).toBe('already-exited')
    expect(await stopTransactionIncumbent(options(), oldSlot(), lockControl())).toMatchObject({
      stopMayBeUnderway: false
    })
    unlinkSync(join(root, '.topo', TOPOD_LOCK_FILE_NAME))
    expect(await stopTransactionIncumbent(options(), oldSlot(), lockControl())).toBeNull()
  })

  it('counts as stopped once liveness proves the PID dead', async () => {
    const lock = { retainOnError: vi.fn(), retain: vi.fn(), recovered: vi.fn() }
    const stopped = await stopTransactionIncumbent(
      options(),
      { version: '0.1.0+old', remoteDir, buildHash: 'unused' },
      lock
    )
    expect(stopped).toBeNull()
    expect(lock.retain).not.toHaveBeenCalled()
  })

  // An older launcher recorded a shell that died while its runtime still holds the data root.
  describe('while a live process still owns the data root', () => {
    beforeEach(() => {
      writeFileSync(join(root, '.topo', TOPOD_LOCK_FILE_NAME), JSON.stringify({ pid: process.pid }))
    })

    it('does not count the incumbent as stopped', async () => {
      const lock = { retainOnError: vi.fn(), retain: vi.fn(), recovered: vi.fn() }
      const stopped = await stopTransactionIncumbent(
        options(),
        { version: '0.1.0+old', remoteDir, buildHash: 'unused' },
        lock
      )
      expect(stopped).toMatchObject({ stopMayBeUnderway: false })
    })

    it('leaves a failed wake uncounted rather than stopped', async () => {
      await expect(slotProvenStopped(options(), remoteDir)).resolves.toBe(false)
      writeFileSync(join(root, '.topo', TOPOD_LOCK_FILE_NAME), JSON.stringify({ pid: 1 << 22 }))
      await expect(slotProvenStopped(options(), remoteDir)).resolves.toBe(true)
      writeFileSync(join(root, '.topo', TOPOD_LOCK_FILE_NAME), JSON.stringify({ pid: process.pid }))
      const incumbent = await readWslTopodIncumbent(
        {
          // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: a failed wake reads only the record and slot paths.
          context: {
            activationRecord: {
              ...emptyTopodActivationRecord(),
              active: '0.1.0+old',
              activatedAt: '2026-11-01T00:00:00.000Z'
            },
            remoteHome: root,
            host: options().host
          } as never,
          slot: options()
        },
        {
          wake: async () => {
            throw new Error('topod_instance_lock_held')
          },
          probe: vi.fn(),
          readBuildHash: vi.fn(),
          listen: vi.fn(),
          census: vi.fn(),
          provenStopped: slotProvenStopped
        }
      )
      expect(incumbent.census.incumbentStopped).toBeUndefined()
    })
  })
})

// The incumbent was proven stopped and could not start, so a failed update leaves it stopped, not fenced.
describeOnPosix('rolling back past an incumbent that could not start', () => {
  it('restores without relaunching the incumbent after the candidate fails', async () => {
    const candidateDir = join(root, '.topo-remote', 'topod-0.2.0+new')
    mkdirSync(candidateDir, { recursive: true })
    writeFileSync(join(candidateDir, TOPOD_PID_FILENAME), `${deadPid()}\n`)
    const lock = lockControl()
    const restored = await restoreAfterRejectedCandidate(options(), lock, {
      launchedDir: candidateDir,
      launchedVersion: '0.2.0+new',
      transactionStartedAt: '2026-12-04T00:00:00.000Z',
      incumbent: oldSlot(),
      restoreState: null,
      leaveIncumbentStopped: true
    })
    expect(restored).toContain('left stopped')
    expect(lock.retain).not.toHaveBeenCalled()
    expect(lock.recovered).toHaveBeenCalled()
  })
})

// The app quit while a Bun server hung in its start, so nothing but its PID file names it.
describe.skipIf(process.platform !== 'linux')('recovering from an interrupted Bun start', () => {
  it('stops the hung server, and never a Node one', async () => {
    const executable = join(remoteDir, 'topod')
    const server = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], {
      argv0: `${executable} --json`
    })
    try {
      writeFileSync(join(remoteDir, TOPOD_PID_FILENAME), String(server.pid))
      const recover = () => quiesceInterruptedTopodSlot(options(), '0.1.0+old', null)
      await expect(recover()).rejects.toThrow('could not be confirmed stopped (unknown)')
      writeFileSync(executable, '#!/bin/sh\nexit 1\n', { mode: 0o755 })
      await expect(recover()).resolves.toBe('exited')
    } finally {
      server.kill('SIGKILL')
    }
  })
})

describe.skipIf(process.platform !== 'linux')(
  'stopping a Node server that never became ready',
  () => {
    let server: ChildProcess
    let target: TopodSlotProcess
    const slot = () => ({
      host: options().host,
      remoteInstallDir: remoteDir,
      nodePath: process.execPath
    })
    const send = (signal: 'TERM' | 'KILL', named = target) =>
      execTopodRemote(options(), stopNeverReadyTopodCommand(slot(), named, signal, 1)).then((out) =>
        out.trim().split('\n').at(-1)
      )
    const start = async (script: string): Promise<TopodSlotProcess> => {
      writeFileSync(
        script,
        "process.on('SIGTERM', () => {}); console.log('up'); setInterval(() => {}, 1000)"
      )
      server = spawn(process.execPath, [script, '--json'], { stdio: ['ignore', 'pipe', 'ignore'] })
      await once(server.stdout!, 'data')
      writeFileSync(join(remoteDir, TOPOD_PID_FILENAME), String(server.pid))
      const found = parseTopodSlotProcess(
        await execTopodRemote(options(), topodSlotProcessCommand(slot()))
      )
      return found?.process ?? { pid: Number(server.pid), startedAt: 'none' }
    }
    const alive = () => server.exitCode === null && server.signalCode === null

    beforeEach(async () => {
      target = await start(join(remoteDir, TOPOD_LAUNCHER_FILENAME))
    })
    afterEach(() => {
      server.kill('SIGKILL')
    })

    it('ends one that ignores SIGTERM', async () => {
      expect(await send('TERM')).toBe('STILL_RUNNING')
      expect(await send('KILL')).toBe('KILLED')
    })

    it.each(['TERM', 'KILL'] as const)(
      'sends no %s to a server it must not stop',
      async (signal) => {
        const readiness = join(remoteDir, TOPOD_READINESS_FILENAME)
        writeFileSync(readiness, `log line\n${JSON.stringify({ type: 'topo_server_ready' })}\n`)
        expect(await send(signal)).toBe('UNKNOWN')
        writeFileSync(readiness, '')

        expect(await send(signal, { ...target, startedAt: '1' })).toBe('UNKNOWN')

        server.kill('SIGSTOP')
        await expect.poll(() => readFileSync(`/proc/${server.pid}/stat`, 'utf8')).toContain(') T ')
        expect(await send(signal)).toBe('UNKNOWN')
        server.kill('SIGCONT')

        const lockDir = join(root, 'fence')
        mkdirSync(lockDir)
        writeFileSync(join(lockDir, TOPOD_FENCE_OWNER_FILENAME), 'another desktop')
        await expect(
          runWithTopodFence({ lockDir, token: 'ours' }, () => send(signal))
        ).rejects.toThrow()
        expect(alive()).toBe(true)
      }
    )

    it('leaves a process with another command line alone', async () => {
      server.kill('SIGKILL')
      const named = await start(join(root, 'other.js'))
      expect(named.startedAt).toBe('none')
      const startedAt = readFileSync(`/proc/${server.pid}/stat`, 'utf8')
        .split(') ')[1]
        .split(' ')[19]
      expect(await send('KILL', { pid: named.pid, startedAt })).toBe('UNKNOWN')
      expect(alive()).toBe(true)
    })
  }
)
