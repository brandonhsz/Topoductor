import { EventEmitter } from 'node:events'
import { afterEach, expect, it, vi } from 'vitest'

vi.mock('../../codex-cli/command', () => ({
  resolveCodexCommandAsync: async () => 'C:\\Tools\\codex.exe'
}))
vi.mock('../../wsl/execution/wsl-runner', () => ({
  runWslProcess: async () => ({ code: 0, environmentResolved: true, stderr: '', timedOut: false })
}))
// The stand-in login writes no auth.json; credential checks have their own tests.
vi.mock('./codex-login-auth-snapshot', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  resolveCodexLoginCloseError: async () => null
}))

import { runCodexLoginSession } from './codex-login-session'
import type { CodexLoginSpawnRequest } from './codex-login-types'

const PROMPT =
  'Open this link\n   https://auth.openai.com/codex/device\n\nEnter this one-time code (expires)\n   ABCD-12345\n\n'
const platform = Object.getOwnPropertyDescriptor(process, 'platform')!
afterEach(() => {
  Object.defineProperty(process, 'platform', platform)
})

async function deviceLogin(home: string) {
  Object.defineProperty(process, 'platform', { configurable: true, value: 'win32' })
  const requests: CodexLoginSpawnRequest[] = []
  const onPrompt = vi.fn()
  await runCodexLoginSession(home, {
    wslCommand: 'wsl.exe',
    proxyEnv: {},
    spawn: (request) => {
      requests.push(request)
      const child = Object.assign(new EventEmitter(), {
        stdout: new EventEmitter(),
        stderr: new EventEmitter(),
        exitCode: null,
        signalCode: null,
        kill: () => true
      })
      queueMicrotask(() => {
        child.stdout.emit('data', Buffer.from(PROMPT))
        child.emit('close', 0)
      })
      return child
    },
    killProcessTree: () => {},
    setCancel: () => {},
    onAuthUrl: () => {},
    deviceAuth: { onPrompt }
  })
  expect(onPrompt).toHaveBeenCalledExactlyOnceWith({
    url: 'https://auth.openai.com/codex/device',
    userCode: 'ABCD-12345'
  })
  return requests[0]!
}

it('reads the device code of a Windows host login from its pipes, not a console window', async () => {
  const request = await deviceLogin('C:\\homes\\account')
  expect(request.stdio).toEqual(['ignore', 'pipe', 'pipe'])
  expect(request.command).toBe('C:\\Tools\\codex.exe')
  expect(request.args).toEqual(['-c', 'cli_auth_credentials_store=file', 'login', '--device-auth'])
})

it('asks a WSL account for a device code too', async () => {
  const request = await deviceLogin('\\\\wsl.localhost\\Ubuntu\\home\\me\\account')
  expect(request.command).toBe('wsl.exe')
  expect(request.args.join(' ')).toContain('login --device-auth')
})
