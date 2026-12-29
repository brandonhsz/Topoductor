import { existsSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { createServer, type Server } from 'node:net'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { TOPOD_LOCK_FILE_NAME } from './topod-instance-lock'
import { readTopodInstanceLockRecord } from './topod-instance-lock-record'
import type { TopodLockRecord } from './topod-instance-lock-record'
import { endedContainerLockNonce } from './topod-lock-holder-socket'
import {
  reclaimStaleTopodInstanceLock,
  type TopodStaleLockReclaimHooks
} from './topod-stale-lock-reclaim'

const roots: string[] = []
const servers: Server[] = []
afterEach(() => {
  vi.unstubAllEnvs()
  for (const server of servers.splice(0)) {
    server.close()
  }
  for (const root of roots.splice(0)) {
    rmSync(root, { recursive: true, force: true })
  }
})

// Short roots keep macOS Unix sockets below the 104-byte limit.
function makeRoot(): string {
  const root = mkdtempSync('/tmp/topod-reclaim-')
  roots.push(root)
  return root
}

const HOLDER_PID = 15698

function holderRecord(overrides: Partial<TopodLockRecord> = {}): TopodLockRecord {
  return {
    pid: HOLDER_PID,
    startedAtMs: 1,
    linuxStartTicks: '77',
    bootId: 'boot-1',
    identity: '1000',
    version: '1.0.0',
    acquiredAt: new Date(Date.now() - 10 * 60_000).toISOString(),
    nonce: 'stale-holder',
    role: 'topod',
    host: 'box',
    ...overrides
  }
}

function rebootedBox(overrides: TopodStaleLockReclaimHooks = {}): TopodStaleLockReclaimHooks {
  return {
    hostname: () => 'box',
    bootId: () => 'boot-2',
    machineIdentity: () => null,
    dataRootIsOnLocalDisk: () => false,
    lockHooks: {
      identity: () => '1000',
      machineIdentity: () => null,
      dataRootIsOnLocalDisk: () => false,
      processIsAlive: () => false,
      incarnation: () => ({ linuxStartTicks: '9', bootId: 'boot-2' })
    },
    ...overrides
  }
}

function writeLock(root: string, record: TopodLockRecord): string {
  const lockPath = join(root, TOPOD_LOCK_FILE_NAME)
  writeFileSync(lockPath, JSON.stringify(record), { mode: 0o600 })
  const writtenAt = new Date(record.acquiredAt)
  utimesSync(lockPath, writtenAt, writtenAt)
  return lockPath
}

// Reclamation is Linux-only; these fixtures need POSIX modes and sockets.
describe.skipIf(process.platform === 'win32')('reclaimStaleTopodInstanceLock (#32177)', () => {
  it('clears a lock from an earlier boot on this host once every check passes and --yes', async () => {
    const root = makeRoot()
    const lockPath = writeLock(root, holderRecord())
    const result = await reclaimStaleTopodInstanceLock(
      root,
      { yes: true, hintRuntime: null },
      rebootedBox()
    )
    expect(result).toMatchObject({ status: 'reclaimed', exitCode: 0 })
    expect(existsSync(lockPath)).toBe(false)
  })

  it('reclaims under --expect-nonce only the record the dry run showed', async () => {
    const root = makeRoot()
    const lockPath = writeLock(root, holderRecord())
    const changed = await reclaimStaleTopodInstanceLock(
      root,
      { yes: true, expectNonce: 'approved-earlier', hintRuntime: null },
      rebootedBox()
    )
    expect(changed).toMatchObject({
      status: 'refused',
      message: 'The lock changed after you checked it. Check it again.'
    })
    expect(existsSync(lockPath)).toBe(true)
    const pinned = await reclaimStaleTopodInstanceLock(
      root,
      { yes: true, expectNonce: 'stale-holder', hintRuntime: null },
      rebootedBox()
    )
    expect(pinned).toMatchObject({ status: 'reclaimed', evidence: { nonce: 'stale-holder' } })
    expect(existsSync(lockPath)).toBe(false)
  })

  it('refuses while the holder still answers at its endpoint', async () => {
    const root = makeRoot()
    writeLock(root, holderRecord())
    const server = createServer()
    servers.push(server)
    await new Promise<void>((resolve) =>
      server.listen(join(root, `o-${HOLDER_PID}-rt.sock`), resolve)
    )
    const result = await reclaimStaleTopodInstanceLock(
      root,
      { yes: true, hintRuntime: null },
      rebootedBox()
    )
    expect(result).toMatchObject({
      status: 'refused',
      exitCode: 1,
      message: expect.stringContaining('Something on this machine answers')
    })
    expect(readTopodInstanceLockRecord(join(root, TOPOD_LOCK_FILE_NAME))?.nonce).toBe(
      'stale-holder'
    )
  })

  it('reclaims a holder whose PID was reused after the reboot, but not one it cannot identify', async () => {
    const reused = makeRoot()
    const reusedLock = writeLock(reused, holderRecord())
    const alive = (incarnation: { linuxStartTicks: string; bootId: string } | null) =>
      rebootedBox({
        lockHooks: {
          ...rebootedBox().lockHooks,
          processIsAlive: () => true,
          incarnation: () => incarnation
        }
      })
    const reclaimed = await reclaimStaleTopodInstanceLock(
      reused,
      { yes: true, hintRuntime: null },
      alive({ linuxStartTicks: '9', bootId: 'boot-2' })
    )
    expect(reclaimed.status).toBe('reclaimed')
    expect(existsSync(reusedLock)).toBe(false)

    const unreadable = makeRoot()
    writeLock(unreadable, holderRecord())
    const refused = await reclaimStaleTopodInstanceLock(
      unreadable,
      { yes: true, hintRuntime: null },
      alive(null)
    )
    expect(refused.status).toBe('refused')
    expect(readTopodInstanceLockRecord(join(unreadable, TOPOD_LOCK_FILE_NAME))?.nonce).toBe(
      'stale-holder'
    )
  })

  it('never clears a record other than the one it checked', async () => {
    const root = makeRoot()
    const lockPath = writeLock(root, holderRecord())
    const swap = async (): Promise<'silent'> => {
      writeLock(root, holderRecord({ nonce: 'newer-holder' }))
      return 'silent'
    }
    writeFileSync(join(root, `o-${HOLDER_PID}-rt.sock`), '')
    const result = await reclaimStaleTopodInstanceLock(
      root,
      { yes: true, hintRuntime: null },
      rebootedBox({ probeEndpoint: swap })
    )
    expect(result.status).toBe('refused')
    expect(readTopodInstanceLockRecord(lockPath)?.nonce).toBe('newer-holder')
    expect(result.message).not.toContain(process.execPath)
    if (process.platform === 'linux') {
      expect(result.message).toContain(`topo serve --reclaim-stale-lock --data-root ${root}`)
    }
  })

  it('refuses a lock refreshed three minutes ago, which NFS caching can show for a live clone (#32918)', async () => {
    const root = makeRoot()
    const acquiredAt = '2026-01-01T00:00:00.000Z'
    writeLock(root, holderRecord({ acquiredAt }))
    const now = () => Date.parse(acquiredAt) + 3 * 60_000
    const result = await reclaimStaleTopodInstanceLock(
      root,
      { yes: true, hintRuntime: null },
      rebootedBox({ now, bootStartedAtMs: () => Date.parse(acquiredAt) - 60_000 })
    )
    expect(result).toMatchObject({
      status: 'refused',
      message: expect.stringContaining('minutes old')
    })
  })
})

// One kernel answers for its sockets across PID namespaces, so a replaced container's lock is judgeable.
describe.skipIf(process.platform !== 'linux')('reclaim tool on a replaced container', () => {
  const acquiredAt = '2026-01-01T00:00:00.000Z'
  const replacement = (hostname = 'box'): TopodStaleLockReclaimHooks => ({
    // Killed seconds after its start: a dead socket needs no waiting time.
    now: () => Date.parse(acquiredAt) + 20_000,
    hostname: () => hostname,
    bootId: () => 'boot-1',
    linuxPidNs: () => '[222]',
    machineIdentity: () => null,
    lockHooks: {
      identity: () => '1000',
      machineIdentity: () => null,
      processIsAlive: () => false,
      incarnation: () => ({ linuxStartTicks: '9', bootId: 'boot-1', linuxPidNs: '[222]' })
    }
  })
  const socketName = `o-${HOLDER_PID}-rt.sock`

  function containerRoot({ startedAfterLockMs = 1_000 } = {}): string {
    const root = makeRoot()
    const holder = holderRecord({ linuxPidNs: '[111]', acquiredAt })
    writeLock(root, holder)
    writeFileSync(
      join(root, 'topo-runtime.json'),
      JSON.stringify({
        runtimeId: 'rt',
        pid: HOLDER_PID,
        // The holder's own mount path for this volume.
        transports: [{ kind: 'unix', endpoint: `/data/${socketName}` }],
        authToken: null,
        startedAt: Date.parse(holder.acquiredAt) + startedAfterLockMs
      })
    )
    return root
  }

  function leaveSocketOfKilledProcess(root: string): void {
    const listenThenDie =
      "require('node:net').createServer().listen(process.argv[1], () => process.kill(process.pid, 'SIGKILL'))"
    spawnSync(process.execPath, ['-e', listenThenDie, join(root, socketName)])
    expect(existsSync(join(root, socketName))).toBe(true)
  }

  const reclaim = (root: string, hooks = replacement()) =>
    reclaimStaleTopodInstanceLock(root, { yes: true, hintRuntime: null }, hooks)

  it.each(['box', 'another-container-id'])(
    'clears the lock once the holder socket is dead, from host %s',
    async (hostname) => {
      const root = containerRoot()
      leaveSocketOfKilledProcess(root)
      expect(await reclaim(root, replacement(hostname))).toMatchObject({ status: 'reclaimed' })
      expect(existsSync(join(root, TOPOD_LOCK_FILE_NAME))).toBe(false)
    }
  )

  it('lets a normal start take the lock only once the holder socket is dead', async () => {
    const restarted = async () => ({ bootId: 'boot-1', linuxPidNs: '[222]' })
    const root = containerRoot()
    expect(await endedContainerLockNonce(root, restarted)).toBeNull()
    leaveSocketOfKilledProcess(root)
    expect(await endedContainerLockNonce(root, restarted)).toBe('stale-holder')
    const otherKernel = async () => ({ bootId: 'boot-2', linuxPidNs: '[222]' })
    expect(await endedContainerLockNonce(root, otherKernel)).toBeNull()
  })

  it.each([
    [
      'the holder still listens',
      async () => {
        const root = containerRoot()
        const server = createServer()
        servers.push(server)
        await new Promise<void>((resolve) => server.listen(join(root, socketName), resolve))
        return root
      }
    ],
    ['the holder left no socket here', async () => containerRoot()],
    [
      'the dead socket is from an earlier run with the same PID',
      async () => {
        const root = containerRoot({ startedAfterLockMs: -1_000 })
        leaveSocketOfKilledProcess(root)
        return root
      }
    ]
  ])('keeps the lock when %s', async (_why, arrange) => {
    const root = await arrange()
    expect(await reclaim(root)).toMatchObject({
      status: 'refused',
      message: expect.stringContaining('cannot be verified from here')
    })
    expect(existsSync(join(root, TOPOD_LOCK_FILE_NAME))).toBe(true)
  })
})
