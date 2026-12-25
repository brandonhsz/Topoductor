import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type {
  BotTurnAnswer,
  BotTurnBeat,
  BotTurnsCloud
} from '../../shared/bot-mirror/bot-turns-cloud-contract'
import { BotMirrorRecords, type BotMirrorRecord } from './bot-mirror-records'
import {
  BOT_TURN_ORDER_GRACE_MS,
  BOT_TURN_STOP_MARGIN_MS,
  BotTurnKeeper,
  botTurnBeatMs
} from './bot-turn-keeper'

const MIRROR = '6f1c2f0e-8d4b-4c55-9a43-1f0f1b9e2a10'
const FIVE_MINUTES = 5 * 60_000

/** The cloud's rules in memory: one holder, a growing turn, claims only after the deadline. */
class FakeCloud implements BotTurnsCloud {
  online = true
  clock = 0
  row: {
    turn: number
    holder: string
    renewedAt: number
    offeredTo: string | null
    hosts: string[]
    seen: Map<string, number>
  } | null = null

  private view(machineId: string): BotTurnAnswer {
    const row = this.row!
    return {
      mirrorId: MIRROR,
      turn: row.turn,
      holderMachineId: row.holder,
      heldByYou: row.holder === machineId,
      expiresInMs: Math.max(0, row.renewedAt + FIVE_MINUTES - this.clock),
      takeoverAfterMs: FIVE_MINUTES,
      working: false,
      revision: 1,
      offeredTo: row.offeredTo,
      hosts: row.hosts.map((id) => ({
        machineId: id,
        syncedRevision: 1,
        seenMsAgo: row.seen.has(id) ? this.clock - row.seen.get(id)! : null
      }))
    }
  }

  beat = vi.fn(async (machineId: string, bots: BotTurnBeat[]) => {
    if (!this.online) {
      return { status: 'failed' as const, error: 'offline' }
    }
    const [beat] = bots
    this.row ??= {
      turn: 1,
      holder: machineId,
      renewedAt: this.clock,
      offeredTo: null,
      hosts: beat!.hosts,
      seen: new Map()
    }
    if (beat!.turn === this.row.turn && this.row.holder === machineId) {
      this.row.renewedAt = this.clock
    }
    this.row.seen.set(machineId, this.clock)
    return { status: 'ok' as const, value: [this.view(machineId)] }
  })

  claim = vi.fn(async (machineId: string, _mirrorId: string, expectedTurn: number) => {
    const row = this.row!
    const granted =
      row.turn === expectedTurn &&
      row.holder !== machineId &&
      (row.offeredTo === machineId || row.renewedAt + FIVE_MINUTES <= this.clock)
    if (granted) {
      Object.assign(row, { turn: row.turn + 1, holder: machineId, renewedAt: this.clock })
      row.offeredTo = null
    }
    return { status: 'ok' as const, value: { granted, bot: this.view(machineId) } }
  })

  offer = vi.fn(async (_machineId: string, _mirrorId: string, _turn: number, to: string | null) => {
    this.row!.offeredTo = to
    return { status: 'ok' as const, value: null }
  })

  leave = vi.fn(async () => ({ status: 'ok' as const, value: null }))
}

let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'bot-turns-'))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

function host(cloud: FakeCloud, machineId: string, turn: number | null, revision = 1) {
  const folder = mkdtempSync(join(dir, `${machineId}-`))
  const records = new BotMirrorRecords(folder)
  const record: BotMirrorRecord = {
    mirrorId: MIRROR,
    botId: `bot-on-${machineId}`,
    hosts: ['windows', 'mac', 'linux'].map((id) => ({ machineId: id, label: id })),
    takeoverAfterMs: FIVE_MINUTES,
    turn,
    revision,
    contentHash: null,
    holderMachineId: null
  }
  void records.put(record)
  const holds = new Map<string, string | null>()
  const events: string[] = []
  const keeper = new BotTurnKeeper({
    cloud,
    enabled: () => true,
    machineId: async () => machineId,
    records,
    setHold: (botId, hold) => holds.set(botId, hold),
    working: () => true,
    refreshRevision: async (current) => current,
    stopWork: async (_record, why) => void events.push(`stop:${why}`),
    tookOver: async (_record, from, asked) =>
      void events.push(`took-over:${from}${asked ? ':asked' : ''}`),
    turnTaken: async (_record, by) => void events.push(`taken-by:${by}`),
    resumed: async (_record, after) => void events.push(`resumed:${after}`),
    changed: () => {},
    now: () => cloud.clock
  })
  return {
    keeper,
    records,
    events,
    hold: () => holds.get(record.botId) ?? null
  }
}

describe('the turn of a bot on several hosts', () => {
  it("beats three times inside the shortest turn's safe window, within bounds", () => {
    expect(botTurnBeatMs([{ takeoverAfterMs: 60_000 }])).toBe(15_000)
    expect(botTurnBeatMs([{ takeoverAfterMs: 120_000 }])).toBe(30_000)
    expect(botTurnBeatMs([{ takeoverAfterMs: FIVE_MINUTES }, { takeoverAfterMs: 120_000 }])).toBe(
      30_000
    )
    expect(botTurnBeatMs([{ takeoverAfterMs: FIVE_MINUTES }])).toBe(45_000)
    expect(botTurnBeatMs([])).toBe(45_000)
  })

  it('starts held everywhere until the cloud says whose turn it is', async () => {
    const cloud = new FakeCloud()
    const windows = host(cloud, 'windows', 1)
    const mac = host(cloud, 'mac', null)
    expect([windows.hold(), mac.hold()]).toEqual(['checking', 'checking'])
    await windows.keeper.tick()
    await mac.keeper.tick()
    expect([windows.hold(), mac.hold()]).toEqual([null, 'elsewhere'])
    expect(windows.events).toEqual(['resumed:checking'])
  })

  it('stops working before its deadline once it cannot reach the cloud', async () => {
    const cloud = new FakeCloud()
    const windows = host(cloud, 'windows', 1)
    await windows.keeper.tick()
    cloud.online = false
    cloud.clock = FIVE_MINUTES - BOT_TURN_STOP_MARGIN_MS - 1
    await windows.keeper.tick()
    expect(windows.hold()).toBe(null)
    cloud.clock += 1
    await windows.keeper.tick()
    expect(windows.hold()).toBe('offline')
    expect(windows.events).toContain('stop:offline')
  })

  it('takes over after the holder goes quiet, and the holder learns it on return', async () => {
    const cloud = new FakeCloud()
    const windows = host(cloud, 'windows', 1)
    const mac = host(cloud, 'mac', null)
    await windows.keeper.tick()
    await mac.keeper.tick()
    cloud.clock = FIVE_MINUTES - 1
    await mac.keeper.tick()
    expect(mac.hold()).toBe('elsewhere')
    cloud.clock = FIVE_MINUTES
    await mac.keeper.tick()
    expect(mac.hold()).toBe(null)
    expect(mac.events).toEqual(['took-over:windows'])
    expect(mac.records.get(MIRROR)?.turn).toBe(2)

    cloud.clock = FIVE_MINUTES * 3
    await mac.keeper.tick()
    await windows.keeper.tick()
    expect(windows.hold()).toBe('elsewhere')
    expect(windows.events).toEqual([
      'resumed:checking',
      'stop:offline',
      'stop:taken',
      'taken-by:mac'
    ])
    expect(windows.records.get(MIRROR)).toMatchObject({ turn: null, holderMachineId: 'mac' })
  })

  it('goes on where it was when it returns and nobody took the turn', async () => {
    const cloud = new FakeCloud()
    const windows = host(cloud, 'windows', 1)
    await windows.keeper.tick()
    cloud.online = false
    cloud.clock = FIVE_MINUTES * 4
    await windows.keeper.tick()
    cloud.online = true
    await windows.keeper.tick()
    expect(windows.hold()).toBe(null)
    expect(windows.events).toEqual(['resumed:checking', 'stop:offline', 'resumed:offline'])
  })

  it('leaves a quiet holder to the reachable host ahead in the order first', async () => {
    const cloud = new FakeCloud()
    const windows = host(cloud, 'windows', 1)
    const mac = host(cloud, 'mac', null)
    const linux = host(cloud, 'linux', null)
    await windows.keeper.tick()
    // Reachable, but this round it does not get to claim.
    cloud.clock = FIVE_MINUTES - 1_000
    await mac.keeper.tick()
    cloud.clock = FIVE_MINUTES
    await linux.keeper.tick()
    expect(linux.hold()).toBe('elsewhere')
    cloud.clock += BOT_TURN_ORDER_GRACE_MS
    await linux.keeper.tick()
    expect(linux.hold()).toBe(null)
    expect(cloud.row?.holder).toBe('linux')
  })

  it('never takes over with nothing copied yet', async () => {
    const cloud = new FakeCloud()
    const windows = host(cloud, 'windows', 1)
    const mac = host(cloud, 'mac', null, 0)
    await windows.keeper.tick()
    cloud.clock = FIVE_MINUTES * 2
    await mac.keeper.tick()
    expect(mac.hold()).toBe('elsewhere')
    expect(cloud.claim).not.toHaveBeenCalled()
  })

  it('hands the turn over on request: it stops here, then the other host takes it at once', async () => {
    const cloud = new FakeCloud()
    const windows = host(cloud, 'windows', 1)
    const mac = host(cloud, 'mac', null)
    await windows.keeper.tick()
    await mac.keeper.tick()
    await windows.keeper.handOver(MIRROR, 'mac')
    expect(windows.hold()).toBe('handing-over')
    expect(windows.events.at(-1)).toBe('stop:handing-over')
    await windows.keeper.tick()
    expect(windows.hold()).toBe('handing-over')
    await mac.keeper.tick()
    expect(mac.events).toEqual(['took-over:windows:asked'])
    await windows.keeper.tick()
    expect(windows.hold()).toBe('elsewhere')
  })
})
