import { execFileSync, spawn } from 'node:child_process'
import { generateKeyPairSync } from 'node:crypto'
import {
  appendFileSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync
} from 'node:fs'
import { connect } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import ssh2 from 'ssh2'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type * as LoopbackRouteAdmission from './forwarding/system-ssh-loopback-route-admission'
import type * as SystemSshArgs from './system-ssh-args'
import type { SshTarget } from '../../../shared/remote-runtime/ssh/ssh-types'

const harness = vi.hoisted(() => ({ launcher: '', configFile: '' }))
vi.mock('../../windows/windows-cli-launcher-path', () => ({
  windowsCliLauncherPath: async () => harness.launcher
}))
// Keeps the user's own ssh config, keys and known hosts out of these logins.
vi.mock('./system-ssh-args', async (importOriginal) => {
  const original = await importOriginal<typeof SystemSshArgs>()
  return {
    ...original,
    buildSshArgs: (target: SshTarget, options?: SystemSshArgs.SystemSshBuildArgsOptions) =>
      original.buildSshArgs(target, { ...options, configFile: harness.configFile })
  }
})

vi.mock('./forwarding/system-ssh-loopback-route-admission', async (importOriginal) => {
  const original = await importOriginal<typeof LoopbackRouteAdmission>()
  return {
    ...original,
    readEffectiveSshConfig: (sshPath: string, args: string[]) =>
      original.readEffectiveSshConfig(sshPath, ['-F', harness.configFile, ...args])
  }
})

import { SshConnection } from '../connection/ssh-connection'
import type { SshCredentialKind } from '../connection/ssh-connection-callbacks'
import { createSystemSshAskpassBridge } from './system-ssh-askpass'
import { runSftpBatch } from './file-transfer/system-ssh-sftp-transfer'
import { findSystemSsh } from './system-ssh-binary'
import { beginSystemSshLogin } from './system-ssh-login-process'

const LAUNCHER = resolve('native/windows-cli-launcher/.build/topo.exe')
const cleanups: (() => void)[] = []
// Each question starts ssh, the launcher and Node, which is slow on a loaded Windows runner.
vi.setConfig({ testTimeout: 60_000 })
let dir = ''

type PasswordServer = {
  port: number
  attempts: string[]
  commands: string[]
  uploads: Buffer[]
  /** Lets anyone in without a password while set. */
  open: boolean
}

function acceptUploads(sftp: ssh2.SFTPWrapper, uploads: Buffer[]): void {
  const { STATUS_CODE } = ssh2.utils.sftp
  const handle = Buffer.from('upload')
  const ok = (id: number): void => sftp.status(id, STATUS_CODE.OK)
  sftp.on('REALPATH', (id) =>
    sftp.name(id, [
      {
        filename: '/',
        longname: '/',
        attrs: { mode: 0, uid: 0, gid: 0, size: 0, atime: 0, mtime: 0 }
      }
    ])
  )
  sftp.on('STAT', (id) => sftp.status(id, STATUS_CODE.NO_SUCH_FILE))
  sftp.on('LSTAT', (id) => sftp.status(id, STATUS_CODE.NO_SUCH_FILE))
  sftp.on('OPEN', (id) => sftp.handle(id, handle))
  sftp.on('WRITE', (id, _handle, _offset, data) => {
    uploads.push(Buffer.from(data))
    ok(id)
  })
  sftp.on('end', () => sftp.end())
  sftp.on('FSETSTAT', ok)
  sftp.on('CLOSE', ok)
}

async function startPasswordServer(password: string): Promise<PasswordServer> {
  const attempts: string[] = []
  const state: PasswordServer = { port: 0, attempts, commands: [], uploads: [], open: false }
  const { commands } = state
  const hostKey = generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    // ssh2 reads this form; its own ed25519 generator sometimes writes a key it cannot parse.
    privateKeyEncoding: { type: 'pkcs1', format: 'pem' }
  }).privateKey
  const server = new ssh2.Server({ hostKeys: [hostKey] }, (client) => {
    client.on('error', () => undefined)
    client.on('authentication', (ctx) => {
      if (state.open) {
        ctx.accept()
        return
      }
      if (ctx.method !== 'password') {
        ctx.reject(['password'])
        return
      }
      attempts.push(ctx.password)
      if (ctx.password === password) {
        ctx.accept()
      } else {
        ctx.reject(['password'])
      }
    })
    client.on('session', (accept) => {
      const session = accept()
      session.on('sftp', (acceptSftp) => acceptUploads(acceptSftp(), state.uploads))
      session.on('exec', (acceptExec, _reject, info) => {
        commands.push(info.command)
        const stream = acceptExec()
        stream.write('TOPO-SYSTEM-SSH-OK\n')
        stream.exit(0)
        stream.end()
      })
    })
    client.on('tcpip', (accept, _reject, info) => {
      const channel = accept()
      const upstream = connect(info.destPort, info.destIP)
      upstream.on('error', () => channel.destroy())
      channel.on('error', () => upstream.destroy())
      channel.pipe(upstream).pipe(channel)
    })
  })
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  cleanups.push(() => server.close())
  const address = server.address()
  if (!address || typeof address === 'string') {
    throw new Error('Expected a TCP address')
  }
  state.port = address.port
  return state
}

type AskedCredential = { kind: SshCredentialKind; detail: string }
type AnswerCredential = (
  asked: AskedCredential,
  askerGone?: AbortSignal
) => Promise<string | null> | string | null

function connectTo(
  server: PasswordServer,
  answer: AnswerCredential,
  target: Partial<SshTarget> = {}
): { connection: SshConnection; asked: AskedCredential[] } {
  const asked: AskedCredential[] = []
  const connection = new SshConnection(
    {
      id: 'askpass-win32',
      label: 'askpass-win32',
      host: '127.0.0.1',
      port: server.port,
      username: 'alice',
      source: 'manual',
      ...target
    },
    {
      onStateChange: () => undefined,
      onCredentialRequest: async (_id, kind, detail, _echo, _signal, askerGone) => {
        asked.push({ kind, detail })
        return answer({ kind, detail }, askerGone)
      }
    }
  )
  cleanups.push(() => void connection.disconnect())
  return { connection, asked }
}

async function runCommand(connection: SshConnection): Promise<number | null> {
  const channel = await connection.exec('echo ok', { wrapCommand: false, closeStdin: true })
  channel.resume()
  return new Promise((done) => channel.on('close', (code: number | null) => done(code)))
}

async function upload(connection: SshConnection, port?: number): Promise<void> {
  const localPath = join(dir, 'payload.txt')
  writeFileSync(localPath, 'payload')
  const target = connection.getTarget()
  await runSftpBatch(
    port === undefined ? target : { ...target, port },
    [`put "${localPath.replaceAll('\\', '/')}" "/payload.txt"`],
    connection.getSystemSshBuildArgsOptions()
  )
}

function processesUsing(executable: string): number {
  const output = execFileSync(
    'powershell.exe',
    [
      '-NoProfile',
      '-Command',
      '@(Get-CimInstance Win32_Process | Where-Object ExecutablePath -eq $env:TOPO_TEST_EXE).Count'
    ],
    { encoding: 'utf8', env: { ...process.env, TOPO_TEST_EXE: executable }, windowsHide: true }
  )
  return Number(output.trim())
}

// CI builds the launcher before this file, so there a missing one must fail rather than skip.
const launcherNotBuilt = !existsSync(LAUNCHER) && !process.env.CI
describe.skipIf(process.platform !== 'win32' || launcherNotBuilt)('Windows ssh.exe askpass', () => {
  beforeEach(() => {
    dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'topo-askpass-win32-')))
    cleanups.push(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10 }))
    harness.launcher = join(dir, 'topo.exe')
    copyFileSync(LAUNCHER, harness.launcher)
    harness.configFile = join(dir, 'ssh_config')
    writeFileSync(
      harness.configFile,
      [
        'StrictHostKeyChecking no',
        `UserKnownHostsFile "${join(dir, 'known_hosts').replaceAll('\\', '/')}"`,
        'PreferredAuthentications password',
        'PubkeyAuthentication no',
        'LogLevel ERROR',
        ''
      ].join('\n')
    )
    vi.stubEnv('TOPO_SSH_FORCE_SYSTEM_TRANSPORT', '1')
  })

  afterEach(async () => {
    vi.unstubAllEnvs()
    for (const cleanup of cleanups.splice(0).toReversed()) {
      cleanup()
    }
  })

  it('asks once for a connection that runs more commands than the prompt limit', async () => {
    const server = await startPasswordServer('se "creto" ñ')
    const { connection, asked } = connectTo(server, () => 'se "creto" ñ')
    await connection.connect()
    for (let index = 0; index < 12; index += 1) {
      expect(await runCommand(connection)).toBe(0)
    }
    expect(server.commands).toHaveLength(13)
    expect(asked).toEqual([{ kind: 'password', detail: 'alice@127.0.0.1' }])
    expect(new Set(server.attempts)).toEqual(new Set(['se "creto" ñ']))
  })

  it('asks again after a typo, then remembers the answer that worked', async () => {
    const server = await startPasswordServer('right')
    const answers = ['typo', 'right', 'right']
    const { connection, asked } = connectTo(server, () => answers.shift() ?? 'unexpected')
    await connection.connect()
    for (let index = 0; index < 3; index += 1) {
      expect(await runCommand(connection)).toBe(0)
    }
    expect(asked).toHaveLength(3)
    expect(server.attempts).toEqual(['typo', 'right', 'right', 'right', 'right'])
  })

  it('gives each host of a ProxyJump its own password', async () => {
    const gateway = await startPasswordServer('gateway-secret')
    const server = await startPasswordServer('target-secret')
    const { connection, asked } = connectTo(
      server,
      ({ detail }) => (detail.startsWith('bob@') ? 'gateway-secret' : 'target-secret'),
      { jumpHost: `bob@127.0.0.1:${gateway.port}` }
    )
    await connection.connect()
    for (let index = 0; index < 5; index += 1) {
      expect(await runCommand(connection)).toBe(0)
    }
    expect(asked.map(({ detail }) => detail)).toEqual(['bob@127.0.0.1', 'alice@127.0.0.1'])
    expect(new Set(gateway.attempts)).toEqual(new Set(['gateway-secret']))
    expect(new Set(server.attempts)).toEqual(new Set(['target-secret']))
  })

  it('keeps asking when both hosts of a ProxyJump share one question', async () => {
    const gateway = await startPasswordServer('gateway-secret')
    const server = await startPasswordServer('target-secret')
    let turn = 0
    const { connection, asked } = connectTo(
      server,
      () => (turn++ % 2 === 0 ? 'gateway-secret' : 'target-secret'),
      { jumpHost: `alice@127.0.0.1:${gateway.port}` }
    )
    await connection.connect()
    expect(await runCommand(connection)).toBe(0)
    expect(asked).toHaveLength(4)
    expect(new Set(gateway.attempts)).toEqual(new Set(['gateway-secret']))
    expect(new Set(server.attempts)).toEqual(new Set(['target-secret']))
  })

  it('never gives a hop the password remembered for a target it shares user and host with', async () => {
    const gateway = await startPasswordServer('gateway-secret')
    const server = await startPasswordServer('target-secret')
    gateway.open = true
    const answers = ['target-secret', 'gateway-secret', 'target-secret']
    const { connection, asked } = connectTo(server, () => answers.shift() ?? 'unexpected', {
      jumpHost: `alice@127.0.0.1:${gateway.port}`
    })
    await connection.connect()
    expect(asked).toHaveLength(1)
    gateway.open = false
    expect(await runCommand(connection)).toBe(0)
    expect(asked).toHaveLength(3)
    expect(gateway.attempts).toEqual(['gateway-secret'])
    expect(server.attempts).toEqual(['target-secret', 'target-secret'])
  })

  it("remembers nothing when a hop's own config has a ProxyCommand", async () => {
    const inner = await startPasswordServer('inner-secret')
    const gateway = await startPasswordServer('gateway-secret')
    const server = await startPasswordServer('target-secret')
    inner.open = true
    gateway.open = true
    const config = harness.configFile.replaceAll('\\', '/')
    appendFileSync(
      harness.configFile,
      [
        'Host gw',
        '  HostName 127.0.0.1',
        '  User bob',
        `  Port ${gateway.port}`,
        `  ProxyCommand "${findSystemSsh()}" -F "${config}" -p ${inner.port} -W %h:%p alice@127.0.0.1`,
        ''
      ].join('\n')
    )
    const answers = ['target-secret', 'inner-secret', 'target-secret']
    const { connection, asked } = connectTo(server, () => answers.shift() ?? 'unexpected', {
      jumpHost: 'gw'
    })
    await connection.connect()
    expect(asked).toHaveLength(1)
    inner.open = false
    expect(await runCommand(connection)).toBe(0)
    expect(asked).toHaveLength(3)
    expect(inner.attempts).toEqual(['inner-secret'])
    expect(server.attempts).toEqual(['target-secret', 'target-secret'])
  })

  it('uploads with the remembered password', async () => {
    const server = await startPasswordServer('right')
    const { connection, asked } = connectTo(server, () => 'right')
    await connection.connect()
    await upload(connection)
    expect(Buffer.concat(server.uploads).toString()).toBe('payload')
    expect(asked).toHaveLength(1)
  })

  it('refuses to upload to a host whose key changed, before any password', async () => {
    const server = await startPasswordServer('right')
    const impostor = await startPasswordServer('right')
    const { connection, asked } = connectTo(server, () => 'right')
    await connection.connect()
    const knownHosts = join(dir, 'known_hosts')
    writeFileSync(
      knownHosts,
      readFileSync(knownHosts, 'utf8').replaceAll(`:${server.port} `, `:${impostor.port} `)
    )
    writeFileSync(
      harness.configFile,
      readFileSync(harness.configFile, 'utf8').replace(
        'StrictHostKeyChecking no',
        'StrictHostKeyChecking ask'
      )
    )
    await expect(upload(connection, impostor.port)).rejects.toThrow(/Host key verification failed/)
    rmSync(knownHosts)
    await expect(upload(connection, impostor.port)).rejects.toThrow(/Host key verification failed/)
    expect(impostor.attempts).toEqual([])
    expect(asked).toHaveLength(1)
  })

  it('ends an upload without empty passwords when its question is cancelled', async () => {
    const server = await startPasswordServer('right')
    // The typo keeps the connect from being remembered, so the upload asks.
    const answers = ['typo', 'right']
    const { connection } = connectTo(server, () => answers.shift() ?? null)
    await connection.connect()
    await expect(upload(connection)).rejects.toThrow(/cancelled/)
    expect(processesUsing(harness.launcher)).toBe(0)
    expect(server.attempts).toEqual(['typo', 'right'])
    expect(server.uploads).toEqual([])
  })

  it('sends no empty passwords past the prompt limit', async () => {
    const server = await startPasswordServer('right')
    const gateway = await startPasswordServer('right')
    gateway.open = true
    const { connection, asked } = connectTo(server, () => 'right', {
      jumpHost: `alice@127.0.0.1:${gateway.port}`
    })
    await connection.connect()
    for (let index = 0; index < 8; index += 1) {
      expect(await runCommand(connection)).toBe(0)
    }
    expect(await runCommand(connection)).not.toBe(0)
    expect(asked).toHaveLength(9)
    expect(server.attempts).toEqual(Array.from({ length: 9 }, () => 'right'))
  })

  it('sends no empty passwords after Cancel', async () => {
    const server = await startPasswordServer('right')
    const { connection, asked } = connectTo(server, () => null)
    await expect(connection.connect()).rejects.toThrow(/cancelled/)
    expect(asked).toHaveLength(1)
    expect(server.attempts).toEqual([])
  })

  it('ends the question and its processes when ssh is closed while asking', async () => {
    const server = await startPasswordServer('right')
    const questionOpen = Promise.withResolvers<void>()
    let questionClosed = false
    // The typo keeps the connect from being remembered, so the next command asks.
    const answers = ['typo', 'right']
    const { connection } = connectTo(server, (_asked, askerGone) => {
      const answer = answers.shift()
      if (answer !== undefined) {
        return answer
      }
      questionOpen.resolve()
      return new Promise((done) =>
        askerGone?.addEventListener('abort', () => {
          questionClosed = true
          done(null)
        })
      )
    })
    await connection.connect()
    const channel = await connection.exec('echo ok', { wrapCommand: false, closeStdin: true })
    const closed = new Promise<void>((done) => channel.on('close', () => done()))
    await questionOpen.promise
    expect(processesUsing(harness.launcher)).toBe(1)
    channel.close()
    await closed
    expect(questionClosed).toBe(true)
    await expect.poll(() => processesUsing(harness.launcher)).toBe(0)
  })

  it('works from an install folder with accents and never runs another topo.exe', async () => {
    const installed = join(dir, 'José 日本', 'bin')
    mkdirSync(installed, { recursive: true })
    const launcher = join(installed, 'topo.exe')
    copyFileSync(LAUNCHER, launcher)
    // Both would answer with a wrong password: the folder ssh runs in, and one earlier in the user's PATH.
    const decoy = join(dir, 'decoy')
    mkdirSync(decoy)
    copyFileSync(
      join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'where.exe'),
      join(decoy, 'topo.exe')
    )
    vi.stubEnv('NoDefaultCurrentDirectoryInExePath', undefined)
    vi.stubEnv('PATH', `${decoy};${process.env.PATH}`)

    const server = await startPasswordServer('right')
    const asked: string[] = []
    const bridge = await createSystemSshAskpassBridge({
      fallbackHostDetail: '127.0.0.1',
      windowsLauncherPath: launcher,
      requestCredential: async (_kind, detail) => {
        asked.push(detail)
        return 'right'
      }
    })
    if (!bridge) {
      throw new Error('Expected an askpass bridge')
    }
    cleanups.push(() => void bridge.dispose())
    const login = beginSystemSshLogin(bridge.env)
    const code = await new Promise<number | null>((done) => {
      spawn(
        findSystemSsh() ?? '',
        ['-F', harness.configFile, '-p', String(server.port), 'alice@127.0.0.1', 'echo ok'],
        { cwd: decoy, env: login.env, stdio: 'ignore', windowsHide: true }
      ).on('exit', done)
    })
    login.finish(code)
    expect(asked).toEqual(['alice@127.0.0.1'])
    expect(server.attempts).toEqual(['right'])
    expect(code).toBe(0)
  })
})
