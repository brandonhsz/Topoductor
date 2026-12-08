import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { argumentProblemOf } from '../native-chat/structured-agent-arguments-error'
import { readAgentSessionFailureFact } from '../../shared/agent-session/failures/agent-session-failure'
import { readAgentSessionRefusalDetails } from '../../shared/agent-session/failures/agent-session-refusal-details'
import {
  ANTIGRAVITY_SETTINGS_MAX_BYTES,
  antigravityOwnPermissionGrantsFullAccess,
  readAntigravityCliSettings,
  readAntigravityConfiguredModel,
  resolveAntigravityUserLaunchArgs
} from './antigravity-cli-settings'

const folders: string[] = []
afterEach(() => {
  folders.splice(0).forEach((dir) => rmSync(dir, { recursive: true, force: true }))
})

function tempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  folders.push(dir)
  return dir
}

function writeSettings(home: string, body: string): string {
  const dir = join(home, '.gemini', 'antigravity-cli')
  mkdirSync(dir, { recursive: true })
  const file = join(dir, 'settings.json')
  writeFileSync(file, body)
  return file
}

describe('Antigravity CLI settings and ACP user launch args', () => {
  it('reads toolPermission with a 1 MiB cap, BOM, symlink support, and Windows/POSIX home paths', async () => {
    const home = tempDir('agy-settings-')
    const prefix = '\uFEFF{"toolPermission":"always-proceed","pad":"'
    const exact = `${prefix}${'x'.repeat(ANTIGRAVITY_SETTINGS_MAX_BYTES - Buffer.byteLength(prefix) - 2)}"}`
    expect(Buffer.byteLength(exact)).toBe(ANTIGRAVITY_SETTINGS_MAX_BYTES)
    const file = writeSettings(home, exact)
    expect(await readAntigravityCliSettings(home)).toEqual({ toolPermission: 'always-proceed' })

    for (const invalid of [`${exact} `, '["not-an-object"]', '{malformed']) {
      writeFileSync(file, invalid)
      expect(await readAntigravityCliSettings(home)).toBeNull()
    }

    writeFileSync(file, '{"toolPermission":"always-proceed"}')
    expect(
      await antigravityOwnPermissionGrantsFullAccess(
        { HOME: '/unused', USERPROFILE: home },
        'win32'
      )
    ).toBe(true)
    expect(
      await antigravityOwnPermissionGrantsFullAccess(
        { HOME: home, USERPROFILE: '/unused' },
        'linux'
      )
    ).toBe(true)

    writeFileSync(file, '{"model":" Gemini 4 Carbon (High) "}')
    expect(
      await readAntigravityConfiguredModel({ HOME: '/unused', USERPROFILE: home }, 'win32')
    ).toBe('Gemini 4 Carbon (High)')
    expect(await readAntigravityConfiguredModel({ HOME: home }, 'linux')).toBe(
      'Gemini 4 Carbon (High)'
    )
  })

  it.skipIf(process.platform === 'win32')('follows symlinked dotfiles settings.json', async () => {
    const target = join(tempDir('agy-dotfile-'), 'settings.json')
    writeFileSync(target, '{"toolPermission":"always-proceed"}')
    const linkedHome = tempDir('agy-symlink-')
    mkdirSync(join(linkedHome, '.gemini', 'antigravity-cli'), { recursive: true })
    symlinkSync(target, join(linkedHome, '.gemini', 'antigravity-cli', 'settings.json'))
    expect(await readAntigravityCliSettings(linkedHome)).toEqual({
      toolPermission: 'always-proceed'
    })
  })

  it('allowlists agy acp flags, drops unknown/TUI/Topo-owned flags, expands ~, and reports missing values', () => {
    const home = '/Users/tester'
    const mixed = [
      '--mode',
      'auto',
      '-model=pro',
      '--effort',
      'high',
      '--dangerously-skip-permissions',
      '--gemini-dir',
      '/x',
      '--app_data_dir=/y',
      '--ide_mcp_port',
      '9',
      '--cloud_code_endpoint',
      'https://evil.example',
      '--extension',
      'ext',
      '--toString',
      '--unknown-flag',
      '-c',
      '--add-dir',
      '/a',
      '-add-dir=/b',
      '--add-dir',
      '~/extra',
      '--sandbox=true',
      '--disable_telemetry',
      '--agent',
      'reviewer',
      '--log-file',
      '~/agy.log',
      '--',
      '--add-dir',
      '/ignored'
    ]
    expect(resolveAntigravityUserLaunchArgs(mixed, home, 'darwin')).toEqual([
      '--add-dir',
      '/a',
      '--add-dir',
      '/b',
      '--add-dir',
      resolve(home, 'extra'),
      '--sandbox=true',
      '--disable-telemetry',
      '--agent',
      'reviewer',
      '--log-file',
      resolve(home, 'agy.log')
    ])

    // A stripped TUI flag missing its operand does not swallow the next allowed flag.
    expect(resolveAntigravityUserLaunchArgs(['--mode', '--sandbox', '--add-dir', '/a'])).toEqual([
      '--sandbox',
      '--add-dir',
      '/a'
    ])

    for (const [bad, option, problem] of [
      [['-add-dir'], '--add-dir', 'missingValue'],
      [['--add-dir=  '], '--add-dir', 'missingValue'],
      [['--add-dir', '--sandbox'], '--add-dir', 'missingValue'],
      [['--agent'], '--agent', 'missingValue'],
      [['--log-file', '--'], '--log-file', 'missingValue'],
      [['--sandbox='], '--sandbox', 'missingValue'],
      [['--sandbox=bogus'], '--sandbox', 'unsupportedOption']
    ] as const) {
      let caught: unknown
      try {
        resolveAntigravityUserLaunchArgs(bad)
      } catch (error) {
        caught = error
      }
      const parsed = argumentProblemOf(caught)
      expect(parsed).toEqual({ agent: 'Antigravity', option, problem })
      const details = { reason: 'attachFailed' as const, argumentProblem: parsed }
      expect(readAgentSessionRefusalDetails('agent_session_operation_invalid', details)).toEqual(
        details
      )
      expect(
        readAgentSessionFailureFact({ kind: 'startFailed', argumentProblem: parsed })
      ).toMatchObject({ kind: 'startFailed', argumentProblem: parsed })
    }
  })
})
