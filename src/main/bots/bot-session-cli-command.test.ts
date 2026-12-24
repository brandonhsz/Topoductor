import { afterEach, beforeEach, expect, it } from 'vitest'
import { installFakeAppEnvironment } from '../../../config/scripts/test-runtime/environment/vitest-host-ports-setup'
import type { AgentSessionRecord } from '../../shared/agent-session/lifecycle/agent-session-record'
import { folderWorkspaceKey } from '../../shared/workspace/identity/workspace-scope'
import { BOT_TOPO_CLI } from './bot-topo-cli-command'
import { botSessionInstructions } from './bot-session-instructions'
import { makeTestBot } from './bot.test-fixture'

const LAUNCHER = '/opt/Topo/resources/bin/topo'
const LOCAL = { executionHostId: 'local', wslDistro: null } as const

const hostPlatform = Object.getOwnPropertyDescriptor(process, 'platform')
const onPlatform = (value: NodeJS.Platform) => Object.defineProperty(process, 'platform', { value })
beforeEach(() => onPlatform('linux'))
afterEach(() => hostPlatform && Object.defineProperty(process, 'platform', hostPlatform))

async function instructions(
  launcher: string | null,
  provider: AgentSessionRecord['provider'],
  place: Partial<Pick<AgentSessionRecord['location'], 'executionHostId' | 'wslDistro'>>
): Promise<string | null> {
  // The launcher is resolved once per data folder.
  installFakeAppEnvironment({
    getPath: () => `/data/${launcher}`,
    isPackaged: () => true,
    getCliLauncherPath: () => launcher
  })
  const bot = makeTestBot({ agent: 'codex', folderWorkspaceId: 'home' })
  return botSessionInstructions(
    { launched: () => {}, linkedSkillsLaunched: () => {} },
    [bot],
    {
      sessionId: 's1',
      provider,
      location: { ...place, workspaceId: folderWorkspaceKey('home') },
      providerHandleChain: [],
      instructionsEachStart: false
    },
    '/bot-home',
    null,
    { readText: async () => null }
  )
}

it('gives a plain launcher path only to a local Codex session on macOS and Linux', async () => {
  expect(await instructions(LAUNCHER, 'codex', LOCAL)).toContain(
    'Run Topo CLI commands as `/opt/Topo/resources/bin/topo` (written `topo` below).'
  )

  const today = await instructions(null, 'codex', LOCAL)
  if (BOT_TOPO_CLI !== 'topo') {
    expect(today).toContain('Run Topo CLI commands as `"${TOPO_CLI_COMMAND:-topo}"`')
  }
  expect(await instructions('/Applications/My Topo.app/bin/topo', 'codex', LOCAL)).toBe(today)
  expect(await instructions("/opt/o'r$c(a)/topo", 'codex', LOCAL)).toBe(today)
  expect(await instructions(LAUNCHER, 'codex', { ...LOCAL, executionHostId: 'ssh:box' })).toBe(
    today
  )
  expect(await instructions(LAUNCHER, 'codex', { ...LOCAL, wslDistro: 'Ubuntu' })).toBe(today)
  expect(await instructions(LAUNCHER, 'codex', {})).toBe(today)
  expect(await instructions(LAUNCHER, 'claude', LOCAL)).toBe(
    await instructions(null, 'claude', LOCAL)
  )
  onPlatform('win32')
  expect(await instructions(LAUNCHER, 'codex', LOCAL)).toBe(today)
})
