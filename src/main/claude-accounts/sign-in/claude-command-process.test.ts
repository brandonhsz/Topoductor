import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { afterEach, describe, expect, it, vi } from 'vitest'

const { spawnProcess, resolveClaudeCommand } = vi.hoisted(() => ({
  spawnProcess: vi.fn(),
  resolveClaudeCommand: vi.fn()
}))

vi.mock('@topo/process-host', () => ({ spawnProcess }))
vi.mock('../../codex-cli/command', () => ({ resolveClaudeCommand }))
vi.mock('../../providers/shell-launch/windows/windows-interactive-login-spawn', () => ({
  buildWindowsHostInteractiveLoginSpawn: () => ({
    command: 'cmd.exe',
    args: [],
    stdio: 'ignore',
    windowsHide: true,
    cleanup: async () => {},
    getTerminationPid: () => null,
    waitForTerminationPid: async () => null,
    readExitCode: async () => 1
  })
}))

import { runClaudeCommandProcess } from './claude-command-process'

const platform = Object.getOwnPropertyDescriptor(process, 'platform')!

function runWindowsLogin(resolvedCommand: string): Promise<string> {
  Object.defineProperty(process, 'platform', { configurable: true, value: 'win32' })
  resolveClaudeCommand.mockReturnValue(resolvedCommand)
  const child = new EventEmitter()
  spawnProcess.mockReturnValue(child)
  const login = runClaudeCommandProcess(
    ['auth', 'login'],
    { windowsPath: 'C:\\config', linuxPath: null, wslDistro: null },
    60_000
  )
  child.emit('exit', 0)
  return login
}

describe('runClaudeCommandProcess Windows interactive login', () => {
  afterEach(() => {
    Object.defineProperty(process, 'platform', platform)
  })

  it('reports a missing CLI when no install was resolved', async () => {
    await expect(runWindowsLogin('claude')).rejects.toThrow('Claude Code CLI not found.')
  })

  it('reports the exit code when a resolved install fails', async () => {
    await expect(runWindowsLogin('C:\\Tools\\claude.exe')).rejects.toThrow(
      'Claude command exited with code 1.'
    )
  })

  it('relays the link and the pasted code over pipes for a login on another device', async () => {
    Object.defineProperty(process, 'platform', { configurable: true, value: 'win32' })
    resolveClaudeCommand.mockReturnValue('C:\\Tools\\claude.exe')
    const child = Object.assign(new EventEmitter(), {
      stdin: new PassThrough(),
      stdout: new PassThrough(),
      stderr: new PassThrough()
    })
    spawnProcess.mockReturnValue(child)
    const printed: string[] = []
    let send: (text: string) => void = () => {}
    const login = runClaudeCommandProcess(
      ['auth', 'login', '--claudeai'],
      { windowsPath: 'C:\\config', linuxPath: null, wslDistro: null },
      60_000,
      {
        keepStdinOpen: true,
        browser: 'C:\\Windows\\System32\\choice.exe',
        onStdout: (text) => printed.push(text),
        onStdin: (write) => {
          send = write
        }
      }
    )
    expect(spawnProcess.mock.lastCall![0]).toMatchObject({
      stdio: ['pipe', 'pipe', 'pipe'],
      env: { CLAUDE_CONFIG_DIR: 'C:\\config', BROWSER: 'C:\\Windows\\System32\\choice.exe' }
    })
    child.stdout.write('link')
    send('code\n')
    await vi.waitFor(() => expect(printed).toEqual(['link']))
    expect(child.stdin.read().toString()).toBe('code\n')
    child.emit('exit', 0)
    child.emit('close', 0)
    await expect(login).resolves.toContain('link')
  })
})
