import { randomUUID } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { getDatabase } from '../src/database/topo-cloud-database'
import { beatTurn, claimTurn, endTurn, offerTurn, readTurn } from '../src/bot-turns/bot-turn-store'
import { freshCloudDatabasePerTest } from './cloud-test-server'
import {
  desktopPkce,
  exchangeCode,
  MACHINE_ID,
  postJson,
  signUpThroughDesktop,
  TestBrowser
} from './browser-session'

freshCloudDatabasePerTest()

const USER = 'user_1'
const WINDOWS = 'machine_windows_0123456789'
const MAC = 'machine_mac_0123456789'
const LINUX = 'machine_linux_0123456789'
const FIVE_MINUTES = 5 * 60_000

const beat = (mirrorId: string, turn: number | null, over: Record<string, unknown> = {}) => ({
  mirrorId,
  turn,
  hosts: [WINDOWS, MAC, LINUX],
  takeoverAfterMs: FIVE_MINUTES,
  working: true,
  revision: 1,
  ...over
})

describe('bot turns', () => {
  it('gives the turn to the first host and only watches from the others', async () => {
    const id = randomUUID()
    const first = await beatTurn(USER, WINDOWS, beat(id, null), 1_000)
    expect([first.turn, first.holderMachineId]).toEqual([1, WINDOWS])
    const other = await beatTurn(USER, MAC, beat(id, null, { revision: 7, working: false }), 2_000)
    expect(other).toMatchObject({
      holderMachineId: WINDOWS,
      renewedAt: 1_000,
      working: true,
      revision: 1
    })
    expect(other.hosts.find((host) => host.machineId === MAC)).toMatchObject({
      syncedRevision: 7,
      seenAt: 2_000
    })
  })

  it('refuses a claim while the holder is on time', async () => {
    const id = randomUUID()
    await beatTurn(USER, WINDOWS, beat(id, null), 0)
    expect(
      await claimTurn(USER, MAC, { mirrorId: id, expectedTurn: 1 }, FIVE_MINUTES - 1)
    ).toBe(false)
    await beatTurn(USER, WINDOWS, beat(id, 1), FIVE_MINUTES - 1)
    expect(await claimTurn(USER, MAC, { mirrorId: id, expectedTurn: 1 }, FIVE_MINUTES + 1)).toBe(
      false
    )
  })

  it('grants an expired turn to exactly one of two hosts asking together', async () => {
    const id = randomUUID()
    await beatTurn(USER, WINDOWS, beat(id, null), 0)
    const claims = await Promise.all(
      [MAC, LINUX].map((machine) =>
        claimTurn(USER, machine, { mirrorId: id, expectedTurn: 1 }, FIVE_MINUTES)
      )
    )
    expect(claims.filter(Boolean)).toHaveLength(1)
    expect((await readTurn(USER, id))?.turn).toBe(2)
  })

  it('tells the returning host its turn is over, and lets it go on when nobody took it', async () => {
    const taken = randomUUID()
    const untouched = randomUUID()
    await beatTurn(USER, WINDOWS, beat(taken, null), 0)
    await beatTurn(USER, WINDOWS, beat(untouched, null), 0)
    await claimTurn(USER, MAC, { mirrorId: taken, expectedTurn: 1 }, FIVE_MINUTES)
    const later = FIVE_MINUTES * 10
    expect(await beatTurn(USER, WINDOWS, beat(taken, 1), later)).toMatchObject({
      turn: 2,
      holderMachineId: MAC,
      renewedAt: FIVE_MINUTES
    })
    expect(await beatTurn(USER, WINDOWS, beat(untouched, 1), later)).toMatchObject({
      turn: 1,
      holderMachineId: WINDOWS,
      renewedAt: later
    })
  })

  it('hands the turn over at once to the host it was offered to, and to no other', async () => {
    const id = randomUUID()
    await beatTurn(USER, WINDOWS, beat(id, null), 0)
    expect(await offerTurn(USER, MAC, { mirrorId: id, turn: 1, to: MAC })).toBe(false)
    expect(await offerTurn(USER, WINDOWS, { mirrorId: id, turn: 1, to: MAC })).toBe(true)
    expect(await claimTurn(USER, LINUX, { mirrorId: id, expectedTurn: 1 }, 10)).toBe(false)
    expect(await claimTurn(USER, MAC, { mirrorId: id, expectedTurn: 1 }, 10)).toBe(true)
    expect(await readTurn(USER, id)).toMatchObject({ holderMachineId: MAC, offeredTo: null })
  })

  it('never grants a turn to a host the bot does not live on, nor across accounts', async () => {
    const id = randomUUID()
    await beatTurn(USER, WINDOWS, beat(id, null, { hosts: [WINDOWS, MAC] }), 0)
    const claim = { mirrorId: id, expectedTurn: 1 }
    expect(await claimTurn(USER, LINUX, claim, FIVE_MINUTES)).toBe(false)
    expect(await claimTurn('user_2', MAC, claim, FIVE_MINUTES)).toBe(false)
  })

  it('keeps a turn granted before the database fell back to an older copy', async () => {
    const id = randomUUID()
    await beatTurn(USER, WINDOWS, beat(id, null), 0)
    const db = await getDatabase()
    await claimTurn(USER, MAC, { mirrorId: id, expectedTurn: 1 }, FIVE_MINUTES)
    await db.execute({
      sql: 'UPDATE bot_turns SET turn = 1, holder_machine_id = ? WHERE mirror_id = ?',
      args: [WINDOWS, id]
    })
    expect(await beatTurn(USER, MAC, beat(id, 2), FIVE_MINUTES + 1)).toMatchObject({
      turn: 2,
      holderMachineId: MAC
    })
  })

  it('drops a host the holder removed, and ends only for the holder', async () => {
    const id = randomUUID()
    await beatTurn(USER, WINDOWS, beat(id, null), 0)
    const kept = await beatTurn(USER, WINDOWS, beat(id, 1, { hosts: [MAC, WINDOWS] }), 1)
    expect(kept.hosts.map((host) => host.machineId)).toEqual([MAC, WINDOWS])
    expect(await endTurn(USER, MAC, id, 1)).toBe(false)
    expect((await readTurn(USER, id))?.hosts).toHaveLength(2)
    expect(await endTurn(USER, WINDOWS, id, 1)).toBe(true)
    expect(await readTurn(USER, id)).toBeNull()
  })

  it('answers over HTTP to the machine the sign-in belongs to, with time left', async () => {
    const pkce = desktopPkce()
    const session = await exchangeCode(await signUpThroughDesktop(new TestBrowser(), pkce), pkce)
    const token = String(session.json.accessToken)
    const id = randomUUID()
    const body = { v: 1, machineId: MACHINE_ID, bots: [beat(id, null, { hosts: [MACHINE_ID] })] }
    const answer = await postJson('/v1/bot-turns/beat', body, token)
    expect(answer.status).toBe(200)
    const [bot] = answer.json.bots as Record<string, unknown>[]
    expect(bot).toMatchObject({ mirrorId: id, turn: 1, heldByYou: true, offeredTo: null })
    expect(bot).not.toHaveProperty('renewedAt')
    expect(Number(bot?.expiresInMs)).toBeGreaterThan(FIVE_MINUTES - 5_000)
    const stranger = await postJson('/v1/bot-turns/beat', { ...body, machineId: MAC }, token)
    expect(stranger.status).toBe(403)
    const leave = { v: 1, machineId: MACHINE_ID, mirrorId: id, turn: 1 }
    expect((await postJson('/v1/bot-turns/leave', leave, token)).status).toBe(200)
    expect((await postJson('/v1/bot-turns/leave', leave, token)).status).toBe(409)
  })
})
