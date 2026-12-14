import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  BOT_TOOLS_TOKEN_ENV,
  TOPO_AGENT_SESSION_ID_ENV
} from '../../shared/agent-session/lifecycle/launch/agent-session-caller-env'
import {
  BOTS_CLI_CREATE_RUNTIME_CAPABILITY,
  BOTS_TEMPLATES_RUNTIME_CAPABILITY
} from '../../shared/bot-runtime-capabilities'
import type { RuntimeRequestSelection } from '../../shared/remote-runtime/rpc/runtime-rpc-envelope'
import { BOT_CREATE_HANDLERS } from './bot-create'

/** `topo bot create` (no --offer) against a host advertising `capabilities`; what it sent, if anything. */
async function createOn(capabilities: string[], flags: [string, string | boolean][]) {
  const sent: { method: string; params: unknown }[] = []
  const call = async (
    method: string,
    params: unknown,
    options?: { requestSelection?: RuntimeRequestSelection }
  ) => {
    sent.push({
      method,
      params: options?.requestSelection?.paramsForStatus({ capabilities }) ?? params
    })
    return { result: { bot: { id: 'bot-1', name: 'Ranger', agent: 'claude' } } }
  }
  const failure = await BOT_CREATE_HANDLERS['bot create']({
    flags: new Map(flags),
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: a direct create uses only client.call.
    client: { call } as never,
    cwd: '/',
    json: true,
    rawArgs: []
  }).then(
    () => null,
    (error: unknown) => error
  )
  return { sent, failure }
}

const ready = [BOTS_CLI_CREATE_RUNTIME_CAPABILITY, BOTS_TEMPLATES_RUNTIME_CAPABILITY]

beforeEach(() => {
  vi.stubEnv(TOPO_AGENT_SESSION_ID_ENV, '')
  vi.stubEnv(BOT_TOOLS_TOKEN_ENV, '')
  vi.spyOn(process.stdout, 'write').mockImplementation(() => true)
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

describe('topo bot create', () => {
  it('creates the bot with its seed, leaving the agent to the host when not named', async () => {
    const { sent, failure } = await createOn(ready, [
      ['name', 'Ranger'],
      ['purpose', 'Triages relay issues.']
    ])
    expect(failure).toBeNull()
    expect(sent).toEqual([
      {
        method: 'bots.create',
        params: { name: 'Ranger', seed: { purpose: 'Triages relay issues.' } }
      }
    ])
  })

  it('fills a template and passes --agent, --project and the calling chat', async () => {
    vi.stubEnv(TOPO_AGENT_SESSION_ID_ENV, 'session-1')
    const { sent, failure } = await createOn(ready, [
      ['template', 'pr-review'],
      ['agent', 'codex'],
      ['project', 'project-1']
    ])
    expect(failure).toBeNull()
    expect(sent[0]?.params).toMatchObject({
      agent: 'codex',
      projectId: 'project-1',
      callerSessionId: 'session-1',
      seed: { templateId: 'pr-review' },
      fromTemplate: { id: 'pr-review' }
    })
  })

  it('refuses a bot run, an older host, and offer-only flags before sending', async () => {
    vi.stubEnv(BOT_TOOLS_TOKEN_ENV, 'token')
    const fromBot = await createOn(ready, [
      ['name', 'Child'],
      ['purpose', 'x']
    ])
    expect(fromBot.sent).toEqual([])
    expect(fromBot.failure).toMatchObject({ message: expect.stringContaining('--offer') })
    vi.stubEnv(BOT_TOOLS_TOKEN_ENV, '')
    const older = await createOn(
      [],
      [
        ['name', 'Ranger'],
        ['purpose', 'x']
      ]
    )
    expect(older.failure).toMatchObject({ code: 'incompatible_runtime' })
    const withOn = await createOn(ready, [
      ['name', 'Ranger'],
      ['purpose', 'x'],
      ['on', 'Server']
    ])
    expect(withOn.sent).toEqual([])
    expect(withOn.failure).toMatchObject({ message: expect.stringContaining('--environment') })
  })
})
