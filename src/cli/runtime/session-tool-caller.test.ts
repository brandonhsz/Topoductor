import { chmod, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { adoptSessionToolCaller } from './session-tool-caller'

// A shared tool process keeps the identity of whichever chat started it.
const inherited = () => ({
  TOPO_AGENT_SESSION_TOOL_TOKEN: 'token-b',
  TOPO_AGENT_SESSION_ID: 'chat-a',
  TOPO_TERMINAL_HANDLE: 'term_a',
  TOPO_BOT_TOOLS_TOKEN: 'bot-a-secret'
})

describe('adoptSessionToolCaller', () => {
  it("takes the host's identity for the token, never the inherited one", async () => {
    const env: NodeJS.ProcessEnv = inherited()
    await adoptSessionToolCaller(env, async (token) =>
      token === 'token-b' ? { env: { TOPO_AGENT_SESSION_ID: 'chat-b' } } : { env: null }
    )
    expect(env).toEqual({
      TOPO_AGENT_SESSION_TOOL_TOKEN: 'token-b',
      TOPO_AGENT_SESSION_ID: 'chat-b'
    })
  })

  it('runs nothing when the host names no one or cannot answer', async () => {
    for (const answer of [
      async () => ({ env: null }),
      async () => {
        throw new Error('runtime_unavailable')
      }
    ]) {
      const env: NodeJS.ProcessEnv = inherited()
      await expect(adoptSessionToolCaller(env, answer)).rejects.toThrow(/ran nothing/)
      expect(env).toEqual({ TOPO_AGENT_SESSION_TOOL_TOKEN: 'token-b' })
    }
  })

  it("refuses a bot's tool whose token never arrived, and only a bot's", async () => {
    const home = await mkdtemp(join(tmpdir(), 'topo-tool-caller-'))
    try {
      await mkdir(join(home, 'topo-sessions'))
      await writeFile(
        join(home, 'topo-sessions', 'local-bot.json'),
        JSON.stringify({ topoBot: '1' })
      )
      await writeFile(join(home, 'topo-sessions', 'local-chat.json'), JSON.stringify({}))
      const noTrade = async () => {
        throw new Error('no token to trade')
      }
      await expect(
        adoptSessionToolCaller({ HERMES_HOME: home, HERMES_SESSION_ID: 'local-bot' }, noTrade)
      ).rejects.toThrow(/ran nothing/)
      // A delegated subagent's tool runs under its own session id, beside its chat's.
      await expect(
        adoptSessionToolCaller(
          { HERMES_HOME: home, HERMES_SESSION_ID: 'child', HERMES_SESSION_CHAT_ID: 'local-bot' },
          noTrade
        )
      ).rejects.toThrow(/ran nothing/)
      await expect(
        adoptSessionToolCaller({ HERMES_HOME: home, HERMES_SESSION_ID: 'local-chat' }, noTrade)
      ).resolves.toBeUndefined()
    } finally {
      await rm(home, { recursive: true, force: true })
    }
  })

  it('applies CLI routing env from the matching session file before trading the token', async () => {
    const home = await mkdtemp(join(tmpdir(), 'topo-tool-caller-'))
    try {
      await mkdir(join(home, 'topo-sessions'))
      await writeFile(
        join(home, 'topo-sessions', 'local-b.json'),
        JSON.stringify({
          TOPO_AGENT_SESSION_TOOL_TOKEN: 'token-b',
          TOPO_USER_DATA_PATH: '/topo-b',
          TOPO_STRUCTURED_SESSION: '1',
          TOPO_ENVIRONMENT: '',
          TOPO_PAIRING_CODE: null,
          TOPO_RUNTIME_SOURCE_ID: 'src-b',
          TOPO_RUNTIME_SOURCE_INCARNATION: 'inc-b',
          TOPO_RUNTIME_SOURCE_PROFILE_PATH: '/topo-b',
          UNRELATED_KEY: 'ignored'
        })
      )
      const env: NodeJS.ProcessEnv = {
        ...inherited(),
        HERMES_HOME: home,
        HERMES_SESSION_ID: 'local-b',
        TOPO_USER_DATA_PATH: '/stale-gateway',
        TOPO_ENVIRONMENT: 'stale-remote',
        TOPO_PAIRING_CODE: 'stale-pair',
        TOPO_RUNTIME_SOURCE_ID: 'stale-src'
      }
      let seenDuringTrade: Record<string, string | undefined> | undefined
      await adoptSessionToolCaller(env, async (token) => {
        seenDuringTrade = {
          TOPO_USER_DATA_PATH: env.TOPO_USER_DATA_PATH,
          TOPO_ENVIRONMENT: env.TOPO_ENVIRONMENT,
          TOPO_PAIRING_CODE: env.TOPO_PAIRING_CODE,
          TOPO_RUNTIME_SOURCE_ID: env.TOPO_RUNTIME_SOURCE_ID,
          TOPO_AGENT_SESSION_ID: env.TOPO_AGENT_SESSION_ID
        }
        return token === 'token-b' ? { env: { TOPO_AGENT_SESSION_ID: 'chat-b' } } : { env: null }
      })
      expect(seenDuringTrade).toEqual({
        TOPO_USER_DATA_PATH: '/topo-b',
        TOPO_ENVIRONMENT: '',
        TOPO_PAIRING_CODE: undefined,
        TOPO_RUNTIME_SOURCE_ID: 'src-b',
        TOPO_AGENT_SESSION_ID: undefined
      })
      expect(env).toMatchObject({
        TOPO_AGENT_SESSION_TOOL_TOKEN: 'token-b',
        TOPO_AGENT_SESSION_ID: 'chat-b',
        TOPO_USER_DATA_PATH: '/topo-b',
        TOPO_STRUCTURED_SESSION: '1',
        TOPO_ENVIRONMENT: '',
        TOPO_RUNTIME_SOURCE_ID: 'src-b',
        TOPO_RUNTIME_SOURCE_INCARNATION: 'inc-b',
        TOPO_RUNTIME_SOURCE_PROFILE_PATH: '/topo-b'
      })
      expect(env.TOPO_PAIRING_CODE).toBeUndefined()
      expect(env.UNRELATED_KEY).toBeUndefined()
    } finally {
      await rm(home, { recursive: true, force: true })
    }
  })

  it('adopts Antigravity file tokens only under TOPO_SHARED_TOOL_PROCESS_PROVIDER=antigravity and fails closed on missing or unreadable files', async () => {
    const appDataDir = await mkdtemp(join(tmpdir(), 'topo-agy-caller-'))
    const lockedFile = join(appDataDir, 'topo-sessions', 'conv-sandboxed.json')
    try {
      await mkdir(join(appDataDir, 'topo-sessions'))
      await writeFile(
        join(appDataDir, 'topo-sessions', 'conv-1.json'),
        JSON.stringify({
          TOPO_AGENT_SESSION_TOOL_TOKEN: 'agy-token-1',
          TOPO_USER_DATA_PATH: '/topo-agy',
          TOPO_STRUCTURED_SESSION: '1'
        })
      )
      await writeFile(
        join(appDataDir, 'topo-sessions', 'conv-bot-closed.json'),
        JSON.stringify({ topoBot: '1' })
      )
      await writeFile(lockedFile, JSON.stringify({ TOPO_AGENT_SESSION_TOOL_TOKEN: 'locked' }))

      // Inside a shared Antigravity server: reads token from file and trades it.
      const sharedEnv: NodeJS.ProcessEnv = {
        TOPO_SHARED_TOOL_PROCESS_PROVIDER: 'antigravity',
        TOPO_STRUCTURED_SESSION: '1',
        ANTIGRAVITY_APP_DATA_DIR: appDataDir,
        ANTIGRAVITY_CONVERSATION_ID: 'conv-1',
        TOPO_AGENT_SESSION_ID: 'stale-other-chat'
      }
      await adoptSessionToolCaller(sharedEnv, async (token) =>
        token === 'agy-token-1' ? { env: { TOPO_AGENT_SESSION_ID: 'agy-chat-1' } } : { env: null }
      )
      expect(sharedEnv.TOPO_AGENT_SESSION_ID).toBe('agy-chat-1')
      expect(sharedEnv.TOPO_USER_DATA_PATH).toBe('/topo-agy')

      // Standalone terminal or nested non-Antigravity structured session ignores Antigravity's file.
      for (const extra of [{}, { TOPO_STRUCTURED_SESSION: '1' }]) {
        const env: NodeJS.ProcessEnv = {
          ...extra,
          ANTIGRAVITY_APP_DATA_DIR: appDataDir,
          ANTIGRAVITY_CONVERSATION_ID: 'conv-1'
        }
        let traded = false
        await adoptSessionToolCaller(env, async () => {
          traded = true
          return { env: null }
        })
        expect(traded).toBe(false)
      }

      // Under TOPO_SHARED_TOOL_PROCESS_PROVIDER=antigravity: missing id, absent file, and closed-bot
      // sentinel ALL fail closed (never falling through as CLI owner).
      const noTrade = async () => ({ env: null })
      await expect(
        adoptSessionToolCaller(
          {
            TOPO_SHARED_TOOL_PROCESS_PROVIDER: 'antigravity',
            ANTIGRAVITY_APP_DATA_DIR: appDataDir
          },
          noTrade
        )
      ).rejects.toThrow(/ran nothing/)
      await expect(
        adoptSessionToolCaller(
          {
            TOPO_SHARED_TOOL_PROCESS_PROVIDER: 'antigravity',
            ANTIGRAVITY_APP_DATA_DIR: appDataDir,
            ANTIGRAVITY_CONVERSATION_ID: 'conv-absent'
          },
          noTrade
        )
      ).rejects.toThrow(/ran nothing/)
      await expect(
        adoptSessionToolCaller(
          {
            TOPO_SHARED_TOOL_PROCESS_PROVIDER: 'antigravity',
            ANTIGRAVITY_APP_DATA_DIR: appDataDir,
            ANTIGRAVITY_CONVERSATION_ID: 'conv-bot-closed'
          },
          noTrade
        )
      ).rejects.toThrow(/ran nothing/)

      // Simulating macOS Seatbelt sandbox blocking reads (EACCES): must fail closed, never become owner.
      if (process.platform !== 'win32' && process.getuid?.() !== 0) {
        await chmod(lockedFile, 0o000)
        await expect(
          adoptSessionToolCaller(
            {
              TOPO_SHARED_TOOL_PROCESS_PROVIDER: 'antigravity',
              ANTIGRAVITY_APP_DATA_DIR: appDataDir,
              ANTIGRAVITY_CONVERSATION_ID: 'conv-sandboxed'
            },
            noTrade
          )
        ).rejects.toThrow(/BypassSandbox: true/)
      }
    } finally {
      await chmod(lockedFile, 0o600).catch(() => undefined)
      await rm(appDataDir, { recursive: true, force: true })
    }
  })

  it('preserves TOPO_CLI_COMMAND under the packaged Windows launcher even when published as a path or null', async () => {
    const appDataDir = await mkdtemp(join(tmpdir(), 'topo-win-launcher-'))
    try {
      await mkdir(join(appDataDir, 'topo-sessions'))
      for (const [id, publishedCommand] of [
        ['conv-path', 'C:\\Users\\alice\\AppData\\Local\\Programs\\topo\\resources\\bin\\topo.exe'],
        ['conv-null', null]
      ] as const) {
        await writeFile(
          join(appDataDir, 'topo-sessions', `${id}.json`),
          JSON.stringify({
            TOPO_AGENT_SESSION_TOOL_TOKEN: `tok-${id}`,
            TOPO_USER_DATA_PATH: '/topo-win',
            TOPO_CLI_COMMAND: publishedCommand
          })
        )
        const env: NodeJS.ProcessEnv = {
          TOPO_SHARED_TOOL_PROCESS_PROVIDER: 'antigravity',
          ANTIGRAVITY_APP_DATA_DIR: appDataDir,
          ANTIGRAVITY_CONVERSATION_ID: id,
          TOPO_WINDOWS_PACKAGED_CLI_LAUNCHER: '1',
          TOPO_CLI_COMMAND: 'topo'
        }
        await adoptSessionToolCaller(env, async () => ({ env: { TOPO_AGENT_SESSION_ID: id } }))
        expect(env.TOPO_CLI_COMMAND).toBe('topo')
        expect(env.TOPO_USER_DATA_PATH).toBe('/topo-win')
      }
    } finally {
      await rm(appDataDir, { recursive: true, force: true })
    }
  })
})
