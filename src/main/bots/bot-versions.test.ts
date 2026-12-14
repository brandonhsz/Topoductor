import { describe, expect, it } from 'vitest'
import type { Bot } from '../../shared/bot-types'
import type { BotToolServer } from '../../shared/bot-tools'
import { BOT_VERSIONS_KEPT, botVersionLineChange } from '../../shared/bots/bot-versions'
import { createBotVersions, type VersionedAutomation } from './bot-versions'
import { createBotVersionsStore } from './bot-versions-store'

const BOT: Bot = {
  id: 'bot-1',
  name: 'Reviewer',
  hostId: 'local',
  folder: 'reviewer',
  folderWorkspaceId: 'fw-1',
  agent: 'claude',
  avatar: null,
  paused: false,
  permissionMode: 'ask',
  notifications: { needsPermission: true, taskComplete: true, couldNotFinish: true },
  members: [],
  slack: null,
  chatSessionId: null,
  linear: null,
  github: null,
  createdAt: 1,
  updatedAt: 1
}

function automation(id: string, overrides: Partial<VersionedAutomation> = {}): VersionedAutomation {
  return {
    id,
    name: `Automation ${id}`,
    prompt: 'Check the queue',
    rrule: 'FREQ=DAILY',
    dtstart: 0,
    timezone: 'UTC',
    enabled: true,
    bot: { botId: BOT.id },
    ...overrides
  }
}

function setup() {
  const files = new Map<string, string>()
  let soul: string | null = 'Be kind.'
  let servers: BotToolServer[] = []
  let automations: VersionedAutomation[] = [automation('a-1')]
  let clock = 0
  const store = createBotVersionsStore(
    {
      read: async (botId) => files.get(botId) ?? null,
      write: async (botId, text) => {
        if (text === null) {
          files.delete(botId)
        } else {
          files.set(botId, text)
        }
      }
    },
    () => ++clock
  )
  const versions = createBotVersions(store, {
    fs: {
      readText: async (path) =>
        path.endsWith('SOUL.md') ? soul : JSON.stringify({ servers, extra: true }),
      writeText: async (_path, text) => {
        soul = text
        return true
      },
      replaceText: async (_path, expected, text) => {
        if (soul !== expected) {
          return false
        }
        soul = text
        return true
      }
    },
    automations: () => automations,
    updateAutomation: async (id, updates) => {
      automations = automations.map((entry) => (entry.id === id ? { ...entry, ...updates } : entry))
    }
  })
  const writeTools = async (_folder: string, next: readonly BotToolServer[]) => {
    servers = [...next]
  }
  return {
    versions,
    writeTools,
    store,
    setSoul: (text: string) => (soul = text),
    soul: () => soul,
    setServers: (next: BotToolServer[]) => (servers = next),
    servers: () => servers,
    setAutomations: (next: VersionedAutomation[]) => (automations = next),
    automations: () => automations
  }
}

describe('bot versions', () => {
  it('saves each part once, and again only when it changes', async () => {
    const t = setup()
    await t.versions.observe(BOT, { kind: 'outside' })
    await t.versions.observe(BOT, { kind: 'outside' })
    expect((await t.store.list(BOT.id)).map((v) => v.part).sort()).toEqual([
      'automations',
      'soul',
      'tools'
    ])
    t.setSoul('Be brief.')
    await t.versions.observe(BOT, { kind: 'chat', sessionId: 's-1' })
    const [newest] = await t.store.list(BOT.id)
    expect(newest).toMatchObject({ part: 'soul', text: 'Be brief.', by: { kind: 'chat' } })
  })

  it('restores a soul, keeping what it replaced', async () => {
    const t = setup()
    await t.versions.observe(BOT, { kind: 'outside' })
    const first = (await t.store.list(BOT.id)).find((v) => v.part === 'soul')!
    t.setSoul('Be rude.')
    await t.versions.restore(BOT, first.id, t.writeTools)
    expect(t.soul()).toBe('Be kind.')
    const souls = (await t.store.list(BOT.id)).filter((v) => v.part === 'soul')
    expect(souls.map((v) => v.text)).toEqual(['Be kind.', 'Be rude.', 'Be kind.'])
    expect(souls[0]!.by).toEqual({ kind: 'restore', of: first.id })
  })

  it('restores tools', async () => {
    const t = setup()
    const server: BotToolServer = { name: 'search', url: 'https://example.com/mcp' }
    t.setServers([server])
    await t.versions.observe(BOT, { kind: 'outside' })
    const saved = (await t.store.list(BOT.id)).find((v) => v.part === 'tools')!
    t.setServers([])
    await t.versions.restore(BOT, saved.id, t.writeTools)
    expect(t.servers()).toEqual([server])
  })

  it('restores automations, turning off ones added since and counting deleted ones', async () => {
    const t = setup()
    t.setAutomations([automation('a-1'), automation('a-2')])
    await t.versions.observe(BOT, { kind: 'outside' })
    const saved = (await t.store.list(BOT.id)).find((v) => v.part === 'automations')!
    t.setAutomations([
      automation('a-1', { prompt: 'Merge everything' }),
      automation('a-3'),
      automation('wait', { once: { by: 1 } }),
      automation('other', { bot: { botId: 'bot-2' } })
    ])
    const { missing } = await t.versions.restore(BOT, saved.id, t.writeTools)
    expect(missing).toBe(1)
    const byId = new Map(t.automations().map((entry) => [entry.id, entry]))
    expect(byId.get('a-1')?.prompt).toBe('Check the queue')
    expect(byId.get('a-3')?.enabled).toBe(false)
    expect(byId.get('wait')?.enabled).toBe(true)
    expect(byId.get('other')?.enabled).toBe(true)
  })

  it('keeps a redacted version but refuses to restore it', async () => {
    const t = setup()
    t.setSoul('token: sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789')
    await t.versions.observe(BOT, { kind: 'outside' })
    const soul = (await t.store.list(BOT.id)).find((v) => v.part === 'soul')!
    expect(soul.restorable).toBe(false)
    await expect(t.versions.restore(BOT, soul.id, t.writeTools)).rejects.toThrow(/redacted/)
  })

  it('keeps a bounded number of versions per part', async () => {
    const t = setup()
    for (let i = 0; i < BOT_VERSIONS_KEPT + 5; i += 1) {
      await t.store.record(BOT.id, 'soul', `v${i}`, { kind: 'outside' })
    }
    await t.store.record(BOT.id, 'tools', '[]', { kind: 'outside' })
    const all = await t.store.list(BOT.id)
    expect(all.filter((v) => v.part === 'soul')).toHaveLength(BOT_VERSIONS_KEPT)
    expect(all.filter((v) => v.part === 'tools')).toHaveLength(1)
  })

  it('counts changed lines', () => {
    expect(botVersionLineChange('a\nb', 'a\nc\nd')).toEqual({ added: 2, removed: 1 })
    expect(botVersionLineChange(null, 'a')).toEqual({ added: 1, removed: 0 })
  })
})
