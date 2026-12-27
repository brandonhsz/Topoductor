// The whole launch command against a real process on the recorded port: proof read from the kernel, nothing moved.
import { spawn, spawnSync, type ChildProcess } from 'node:child_process'
import { once } from 'node:events'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { getRemoteHostPlatform } from '../../ssh/remote-host/ssh-remote-platform'
import { topodLaunchCommand } from './topod-remote-launch'

// Accepts and never answers, like a frozen server.
const SILENT_LISTENER =
  "const s=require('node:net').createServer(()=>{}).listen(0,'127.0.0.1',()=>console.log(s.address().port))"

describe.skipIf(process.platform !== 'linux')('launching with old server files set aside', () => {
  let root = ''
  let holder: ChildProcess | null = null
  afterEach(() => {
    holder?.kill('SIGKILL')
    rmSync(root, { recursive: true, force: true })
  })

  it.each([
    ['another program', ['/srv/web.js'], (_pid: number, port: number) => `HELD:P:${port}:here`],
    ['a Topo server', ['/opt/topod', '--json'], (pid: number) => `HELD:S:${pid}`]
  ])(
    'refuses and names %s',
    async (_kind, args, reason) => {
      root = mkdtempSync(join(tmpdir(), 'topod-set-aside-launch-'))
      const slot = join(root, '.topo-remote', 'topod-1')
      const data = join(root, '.topo')
      mkdirSync(slot, { recursive: true })
      mkdirSync(data)
      writeFileSync(join(slot, 'topod.js'), 'process.exit(1)')
      const child = spawn(process.execPath, ['-e', SILENT_LISTENER, '--', ...args], {
        stdio: ['ignore', 'pipe', 'ignore']
      })
      holder = child
      const [announced] = await once(child.stdout, 'data')
      const port = Number(String(announced))
      const metadata = JSON.stringify({
        transports: [{ kind: 'websocket', endpoint: `ws://127.0.0.1:${port}` }]
      })
      writeFileSync(join(data, 'topo-runtime.json'), metadata)
      const command = topodLaunchCommand(
        getRemoteHostPlatform('linux-x64'),
        {
          remoteInstallDir: slot,
          nodePath: process.execPath,
          fullVersion: '1',
          userDataDir: data,
          bindHost: '127.0.0.1',
          port: 0,
          activationRoot: join(root, '.topo-remote')
        },
        'setsid',
        [],
        { setAsideLeftovers: true }
      )
      const { stdout } = spawnSync('/bin/sh', ['-c', command], {
        encoding: 'utf8',
        env: { ...process.env, WSL_DISTRO_NAME: 'Ubuntu' }
      })
      expect(stdout).toContain(`TOPOD_LAUNCH_BLOCKED_REASON=${reason(child.pid ?? 0, port)}\n`)
      expect(readFileSync(join(data, 'topo-runtime.json'), 'utf8')).toBe(metadata)
      expect(readdirSync(data)).toEqual(['topo-runtime.json'])
    },
    30_000
  )
})
