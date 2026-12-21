import { describe, expect, it, vi } from 'vitest'
import { detectHostTools, type HostToolDetectionDeps } from './host-tool-detection'

type Replies = Record<string, string | null>

function host(
  platform: NodeJS.Platform,
  replies: Replies,
  overrides: Partial<HostToolDetectionDeps> = {}
): HostToolDetectionDeps {
  return {
    platform,
    prepare: async () => {},
    run: vi.fn(async (program: string, args: readonly string[]) => {
      const reply = replies[[program, ...args].join(' ')] ?? null
      return { code: reply === null ? 1 : 0, stdout: reply ?? '', stderr: '', timedOut: false }
    }),
    findCommands: async () => new Set(),
    exists: async () => false,
    isWslAvailable: async () => false,
    env: {},
    ...overrides
  }
}

const SIMULATORS = 'xcrun simctl list devices available'
const IDENTITIES = '/usr/bin/security find-identity -v -p codesigning'

describe('detectHostTools', () => {
  it('reports a Mac that can build, simulate and sign for iOS', async () => {
    const report = await detectHostTools(
      host('darwin', {
        '/usr/bin/xcode-select -p': '/Applications/Xcode.app/Contents/Developer\n',
        'xcodebuild -version': 'Xcode 26.1\nBuild version 17B55\n',
        [SIMULATORS]: '== Devices ==\n-- iOS 26.1 --\n    iPhone 16 Pro (A1B2) (Shutdown) \n',
        [IDENTITIES]: '  1) ABC "Apple Development"\n     1 valid identities found\n'
      })
    )
    expect(report.tools).toEqual([
      { id: 'xcode', version: '26.1' },
      { id: 'ios-simulator' },
      { id: 'apple-signing' }
    ])
  })

  it.each(['/Library/Developer/CommandLineTools\n', null])(
    'never runs the shims that open an installer when Xcode is not selected (%s)',
    async (selected) => {
      const deps = host('darwin', { '/usr/bin/xcode-select -p': selected })
      expect((await detectHostTools(deps)).tools).toEqual([])
      const programs = vi.mocked(deps.run).mock.calls.map(([program]) => program)
      expect(programs).not.toContain('xcodebuild')
      expect(programs).not.toContain('xcrun')
    }
  )

  it('does not count simulators or signing identities a Mac lacks', async () => {
    const report = await detectHostTools(
      host('darwin', {
        '/usr/bin/xcode-select -p': '/Applications/Xcode.app/Contents/Developer\n',
        'xcodebuild -version': 'Xcode 26.1\n',
        [SIMULATORS]:
          '== Devices ==\n-- iOS 26.1 --\n-- tvOS 26.1 --\n    Apple TV (C3) (Shutdown)\n',
        [IDENTITIES]: '     0 valid identities found\n'
      })
    )
    expect(report.tools).toEqual([{ id: 'xcode', version: '26.1' }])
  })

  it('skips an installed Docker whose daemon is stopped', async () => {
    const deps = host(
      'win32',
      {},
      {
        findCommands: async () => new Set(['docker']),
        isWslAvailable: async () => true
      }
    )
    expect((await detectHostTools(deps)).tools).toEqual([{ id: 'wsl' }])
  })

  it('keeps the other tools when one probe fails', async () => {
    const deps = host(
      'win32',
      {},
      {
        env: { ANDROID_HOME: 'sdk' },
        exists: async () => true,
        isWslAvailable: async () => {
          throw new Error('wsl.exe failed')
        }
      }
    )
    expect((await detectHostTools(deps)).tools).toEqual([{ id: 'android-sdk' }])
  })
})
