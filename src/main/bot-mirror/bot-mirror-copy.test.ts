import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Bot } from '../../shared/bot-types'
import {
  BOT_MIRROR_METHODS,
  BotMirrorFileParams,
  BotMirrorOfferParams,
  BotMirrorSettleParams
} from '../../shared/bot-mirror/bot-mirror-contract'
import { BotSchema } from '../../shared/bots/core/bot-record-schemas'
import { BotMirrorReceiver } from './bot-mirror-receiver'
import { BotMirrorRecords, type BotMirrorRecord } from './bot-mirror-records'
import { BotMirrorSender } from './bot-mirror-sender'

const MIRROR = '0b5f8c1e-9a6d-4e2f-8c3b-7d1e2f3a4b5c'
let root: string

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'bot-mirror-copy-'))
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

function bot(id: string, name: string): Bot {
  return BotSchema.parse({
    id,
    name,
    hostId: 'local',
    members: [],
    slack: null,
    createdAt: 1,
    updatedAt: 1,
    agent: 'claude',
    avatar: null,
    paused: false,
    notifications: { needsPermission: true, taskComplete: true, couldNotFinish: true },
    folder: id,
    folderWorkspaceId: id
  })
}

function write(path: string, text: string) {
  mkdirSync(join(path, '..'), { recursive: true })
  writeFileSync(path, text)
}

function setup() {
  const windowsHome = join(root, 'windows-home')
  write(join(windowsHome, 'SOUL.md'), '# Pingo\nBuilds apps.\n')
  write(join(windowsHome, 'MEMORY.md'), '- 2026-12-21 the app is Ruta\n')
  write(join(windowsHome, 'memory', 'ruta.md'), 'Ruta uses Expo.\n')
  write(join(windowsHome, 'skills', 'ship', 'SKILL.md'), '---\nname: ship\n---\nShip it.\n')
  write(join(windowsHome, 'AGENTS.md'), 'generated, never copied\n')
  const windowsRecords = new BotMirrorRecords(join(root, 'windows-data'))
  const record: BotMirrorRecord = {
    mirrorId: MIRROR,
    botId: 'pingo',
    hosts: [
      { machineId: 'windows', label: 'Windows PC' },
      { machineId: 'mac', label: 'Mac mini' }
    ],
    takeoverAfterMs: 300_000,
    turn: 1,
    revision: 0,
    contentHash: null,
    holderMachineId: 'windows'
  }
  void windowsRecords.put(record)

  const macBots: Bot[] = []
  const macRecords = new BotMirrorRecords(join(root, 'mac-data'))
  const held: string[] = []
  const receiver = new BotMirrorReceiver({
    userDataPath: join(root, 'mac-data'),
    records: macRecords,
    machineId: async () => 'mac',
    bots: {
      list: () => macBots,
      create: async (input) => {
        const made = bot(`mac-${input.name.toLowerCase()}`, input.name)
        macBots.push(made)
        return made
      },
      update: async (botId, updates) => {
        const index = macBots.findIndex((entry) => entry.id === botId)
        macBots[index] = BotSchema.parse({ ...macBots[index]!, ...updates })
        return macBots[index]!
      },
      endFirstRun: async () => {}
    },
    botHome: (entry) => join(root, 'mac-homes', entry.folder),
    heldElsewhere: (botId) => void held.push(botId),
    copied: () => {}
  })
  const calls: string[] = []
  let pingo = bot('pingo', 'Pingo')
  const sender = new BotMirrorSender({
    userDataPath: join(root, 'windows-data'),
    records: windowsRecords,
    machineId: async () => 'windows',
    holderLabel: () => 'Windows PC',
    bot: () => pingo,
    botHome: () => windowsHome,
    activity: async () => ({
      chat: '[user] build the iOS app\n\n[assistant] building',
      lastAsk: 'build the iOS app',
      working: true,
      work: [],
      items: [{ number: 3, title: 'Publish Ruta', status: 'working', note: null }]
    }),
    code: async () => [],
    call: vi.fn(async (_machineId: string, method: string, params: unknown) => {
      calls.push(method)
      if (method === BOT_MIRROR_METHODS.offer) {
        return receiver.offer(BotMirrorOfferParams.parse(params))
      }
      if (method === BOT_MIRROR_METHODS.file) {
        return receiver.file(BotMirrorFileParams.parse(params))
      }
      if (method === BOT_MIRROR_METHODS.settle) {
        return receiver.settle(BotMirrorSettleParams.parse(params))
      }
      throw new Error(`unexpected ${method}`)
    }),
    sendCode: async () => {}
  })
  const refresh = async () => {
    const current = await sender.refresh(windowsRecords.get(MIRROR)!)
    await sender.settled()
    return current
  }
  return {
    windowsHome,
    macHome: () => join(root, 'mac-homes', macBots[0]!.folder),
    macBots,
    macRecords,
    receiver,
    calls,
    held,
    refresh,
    rename: (name: string) => {
      pingo = { ...pingo, name }
    }
  }
}

describe('a bot copied to its other host', () => {
  it('arrives whole: who it is, its memory, skills, chat and state, held until its turn', async () => {
    const t = setup()
    const sent = await t.refresh()
    expect(sent.revision).toBe(1)
    expect(t.macBots.map((entry) => entry.name)).toEqual(['Pingo'])
    expect(t.held).toEqual(['mac-pingo'])
    const home = t.macHome()
    expect(readFileSync(join(home, 'SOUL.md'), 'utf8')).toContain('Builds apps.')
    expect(readFileSync(join(home, 'memory', 'ruta.md'), 'utf8')).toBe('Ruta uses Expo.\n')
    expect(existsSync(join(home, 'skills', 'ship', 'SKILL.md'))).toBe(true)
    expect(existsSync(join(home, 'AGENTS.md'))).toBe(false)
    const state = t.receiver.stateFolder(MIRROR)
    expect(readFileSync(join(state, 'chat.md'), 'utf8')).toContain('build the iOS app')
    expect(JSON.parse(readFileSync(join(state, 'state.json'), 'utf8'))).toMatchObject({
      holderLabel: 'Windows PC',
      working: true,
      items: [{ number: 3, title: 'Publish Ruta' }]
    })
    expect(t.macRecords.get(MIRROR)).toMatchObject({
      turn: null,
      revision: 1,
      holderMachineId: 'windows'
    })
  })

  it('sends nothing when nothing changed, and only the changed file when one did', async () => {
    const t = setup()
    await t.refresh()
    t.calls.length = 0
    expect((await t.refresh()).revision).toBe(1)
    expect(t.calls).toEqual([])
    writeFileSync(
      join(t.windowsHome, 'MEMORY.md'),
      '- 2026-12-21 the app is Ruta\n- ships Friday\n'
    )
    expect((await t.refresh()).revision).toBe(2)
    expect(t.calls).toEqual([
      BOT_MIRROR_METHODS.offer,
      BOT_MIRROR_METHODS.file,
      BOT_MIRROR_METHODS.settle
    ])
    expect(readFileSync(join(t.macHome(), 'MEMORY.md'), 'utf8')).toContain('ships Friday')
  })

  it('removes what the holder removed, and follows a rename', async () => {
    const t = setup()
    await t.refresh()
    rmSync(join(t.windowsHome, 'memory', 'ruta.md'))
    t.rename('Pingo Dev')
    await t.refresh()
    expect(existsSync(join(t.macHome(), 'memory', 'ruta.md'))).toBe(false)
    expect(t.macBots[0]?.name).toBe('Pingo Dev')
  })

  it('refuses a copy while it holds the turn itself', async () => {
    const t = setup()
    await t.refresh()
    await t.macRecords.put({ ...t.macRecords.get(MIRROR)!, turn: 2 })
    writeFileSync(join(t.windowsHome, 'SOUL.md'), 'changed')
    await t.refresh()
    expect(readFileSync(join(t.macHome(), 'SOUL.md'), 'utf8')).not.toBe('changed')
  })

  it('never writes outside the copied names, nor a file it did not ask for', async () => {
    const t = setup()
    await t.refresh()
    await t.receiver.offer(
      BotMirrorOfferParams.parse({
        meta: {
          mirrorId: MIRROR,
          hosts: [{ machineId: 'mac', label: 'Mac mini' }],
          takeoverAfterMs: 300_000,
          holderMachineId: 'windows'
        },
        settings: {
          name: 'Pingo',
          agent: 'claude',
          avatar: null,
          notifications: t.macBots[0]!.notifications
        },
        revision: 9,
        contentHash: 'a'.repeat(64),
        files: [{ path: 'AGENTS.md', sha256: 'b'.repeat(64), size: 3 }]
      })
    )
    await expect(
      t.receiver.file({ mirrorId: MIRROR, path: 'AGENTS.md', offset: 0, contentBase64: 'eHh4' })
    ).rejects.toThrow('bot_mirror_not_asked')
  })

  it('keeps the old copy when a file arrives cut off', async () => {
    const t = setup()
    await t.refresh()
    writeFileSync(join(t.windowsHome, 'SOUL.md'), '# Pingo\nBuilds apps and games.\n')
    const offer = await t.receiver.offer(
      BotMirrorOfferParams.parse({
        meta: {
          mirrorId: MIRROR,
          hosts: [
            { machineId: 'windows', label: 'Windows PC' },
            { machineId: 'mac', label: 'Mac mini' }
          ],
          takeoverAfterMs: 300_000,
          holderMachineId: 'windows'
        },
        settings: {
          name: 'Pingo',
          agent: 'claude',
          avatar: null,
          notifications: t.macBots[0]!.notifications
        },
        revision: 5,
        contentHash: 'c'.repeat(64),
        files: [{ path: 'SOUL.md', sha256: 'd'.repeat(64), size: 40 }]
      })
    )
    expect(offer.need).toEqual(['SOUL.md'])
    await t.receiver.file({
      mirrorId: MIRROR,
      path: 'SOUL.md',
      offset: 0,
      contentBase64: 'IyBQaW5nbw=='
    })
    await expect(
      t.receiver.settle({ mirrorId: MIRROR, revision: 5, contentHash: 'c'.repeat(64) })
    ).rejects.toThrow('bot_mirror_incomplete')
    expect(readFileSync(join(t.macHome(), 'SOUL.md'), 'utf8')).toContain('Builds apps.')
    expect(t.macRecords.get(MIRROR)?.revision).toBe(1)
  })
})
