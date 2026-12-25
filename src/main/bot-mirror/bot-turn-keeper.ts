// Keeps this host's side of each shared bot's turn: renews the ones it holds, stops working before the
// cloud could give one away, and takes over from a host that went quiet.
import type {
  BotTurnAnswer,
  BotTurnBeat,
  BotTurnsCloud
} from '../../shared/bot-mirror/bot-turns-cloud-contract'
import type { BotTurnHold } from '../bots/bot-turn-gate'
import { isBackgroundRefreshSuspended } from '../power/system-power-lifecycle'
import type { BotMirrorRecord, BotMirrorRecords } from './bot-mirror-records'

const BOT_TURN_MIN_BEAT_MS = 15_000
const BOT_TURN_MAX_BEAT_MS = 45_000
// The holder stops this long before the cloud's deadline, so a slow stop never overlaps the next host.
export const BOT_TURN_STOP_MARGIN_MS = 30_000
// A host earlier in the order that is reachable gets this long to claim before the next one does.
export const BOT_TURN_ORDER_GRACE_MS = 45_000
// Seen within two of the longest beats: a host beating that slowly still counts as awake.
const HOST_AWAKE_MS = 2 * BOT_TURN_MAX_BEAT_MS + 10_000

/** Three beats fit in the shortest turn's safe window, so one lost beat never stops the holder. */
export function botTurnBeatMs(
  records: readonly Pick<BotMirrorRecord, 'takeoverAfterMs'>[]
): number {
  const shortest = Math.min(...records.map((record) => record.takeoverAfterMs))
  const beat = Math.floor((shortest - BOT_TURN_STOP_MARGIN_MS) / 3)
  return Number.isFinite(beat)
    ? Math.min(BOT_TURN_MAX_BEAT_MS, Math.max(BOT_TURN_MIN_BEAT_MS, beat))
    : BOT_TURN_MAX_BEAT_MS
}

export type BotTurnKeeperDeps = {
  cloud: BotTurnsCloud
  /** Signed in to a Topo Cloud that arbitrates turns. */
  enabled: () => boolean
  machineId: () => Promise<string>
  records: BotMirrorRecords
  /** Null lets the bot work here. */
  setHold: (botId: string, hold: BotTurnHold | null) => void
  working: (record: BotMirrorRecord) => boolean
  /** The holder's newest revision of the bot, or the newest this backup has copied. */
  refreshRevision: (record: BotMirrorRecord, holding: boolean) => Promise<BotMirrorRecord>
  /** Ends what the bot is running here; resolves once it has stopped. */
  stopWork: (record: BotMirrorRecord, why: 'offline' | 'taken' | 'handing-over') => Promise<void>
  /** This host just took the turn from `from`. */
  tookOver: (record: BotMirrorRecord, from: string, asked: boolean) => Promise<void>
  /** Another host took the turn this one held. */
  turnTaken: (record: BotMirrorRecord, by: string) => Promise<void>
  /** The turn is still this host's after a restart or time offline. */
  resumed: (record: BotMirrorRecord, after: 'offline' | 'checking') => Promise<void>
  changed: () => void
  /** Milliseconds that keep counting while the machine sleeps. */
  now?: () => number
}

type Known = { answer: BotTurnAnswer; at: number }

export class BotTurnKeeper {
  private readonly known = new Map<string, Known>()
  private readonly holds = new Map<string, BotTurnHold | null>()
  /** When this host's own turn stops being safe to work under. */
  private readonly safeUntil = new Map<string, number>()
  private readonly now: () => number
  private timer: ReturnType<typeof setTimeout> | null = null
  private running = false
  private ticking: Promise<void> | null = null

  constructor(private readonly deps: BotTurnKeeperDeps) {
    this.now = deps.now ?? Date.now
    // Until the cloud answers, another host may have taken any of them.
    for (const record of deps.records.list()) {
      this.hold(record, 'checking')
    }
  }

  start(): void {
    if (!this.running) {
      this.running = true
      void this.loop()
    }
  }

  stop(): void {
    this.running = false
    if (this.timer) {
      clearTimeout(this.timer)
    }
  }

  answer(mirrorId: string): BotTurnAnswer | null {
    return this.known.get(mirrorId)?.answer ?? null
  }

  holdOf(mirrorId: string): BotTurnHold | null {
    return this.holds.get(mirrorId) ?? null
  }

  private async loop(): Promise<void> {
    await this.tick().catch((error: unknown) =>
      console.warn('[bot-mirror] turn check failed', error)
    )
    if (this.running) {
      this.timer = setTimeout(() => void this.loop(), botTurnBeatMs(this.deps.records.list()))
      this.timer.unref?.()
    }
  }

  /** One round for every shared bot; a call during a round joins it. */
  tick(): Promise<void> {
    this.ticking ??= this.round().finally(() => {
      this.ticking = null
    })
    return this.ticking
  }

  private async round(): Promise<void> {
    if (this.deps.records.list().length === 0) {
      return
    }
    // First: a machine that just woke must stop before it asks anyone anything.
    await this.stopExpired()
    // An asleep host can't work its turns: no beat, so a backup takes over when they run out.
    if (!this.deps.enabled() || isBackgroundRefreshSuspended()) {
      return
    }
    const machineId = await this.deps.machineId()
    const beats: BotTurnBeat[] = []
    for (const record of this.deps.records.list()) {
      const current = await this.deps
        .refreshRevision(record, this.holds.get(record.mirrorId) === null)
        .catch((error: unknown) => {
          console.warn('[bot-mirror] copying a shared bot failed', error)
          return this.deps.records.get(record.mirrorId) ?? record
        })
      beats.push({
        mirrorId: current.mirrorId,
        turn: current.turn,
        hosts: current.hosts.map((host) => host.machineId),
        takeoverAfterMs: current.takeoverAfterMs,
        working: this.holds.get(current.mirrorId) === null && this.deps.working(current),
        revision: current.revision
      })
    }
    // Counted from before the request: the cloud's own deadline is never earlier than this.
    const askedAt = this.now()
    const answer = await this.deps.cloud.beat(machineId, beats)
    if (answer.status !== 'ok') {
      await this.stopExpired()
      return
    }
    for (const bot of answer.value) {
      const record = this.deps.records.get(bot.mirrorId)
      if (record) {
        this.known.set(bot.mirrorId, { answer: bot, at: askedAt })
        await this.settle(record, bot, machineId, askedAt)
      }
    }
    this.deps.changed()
  }

  private async settle(
    record: BotMirrorRecord,
    bot: BotTurnAnswer,
    machineId: string,
    askedAt: number
  ): Promise<void> {
    if (bot.heldByYou) {
      await this.keep(record, bot, askedAt)
      return
    }
    if (record.turn !== null) {
      await this.giveUp(record, bot)
    } else {
      this.hold(record, 'elsewhere')
      if (record.holderMachineId !== bot.holderMachineId) {
        await this.deps.records.put({ ...record, holderMachineId: bot.holderMachineId })
      }
    }
    const current = this.deps.records.get(record.mirrorId)
    if (current && this.shouldClaim(current, bot, machineId)) {
      await this.claim(current, bot, machineId)
    }
  }

  private async keep(record: BotMirrorRecord, bot: BotTurnAnswer, askedAt: number): Promise<void> {
    this.safeUntil.set(record.mirrorId, askedAt + bot.takeoverAfterMs - BOT_TURN_STOP_MARGIN_MS)
    const before = this.holds.get(record.mirrorId) ?? null
    if (before === 'handing-over' && bot.offeredTo !== null) {
      return
    }
    const next = { ...record, turn: bot.turn, holderMachineId: bot.holderMachineId }
    if (record.turn !== bot.turn || record.holderMachineId !== bot.holderMachineId) {
      await this.deps.records.put(next)
    }
    this.hold(next, null)
    if (before === 'offline' || before === 'checking') {
      await this.deps.resumed(next, before)
    }
  }

  private async giveUp(record: BotMirrorRecord, bot: BotTurnAnswer): Promise<void> {
    this.hold(record, 'elsewhere')
    this.safeUntil.delete(record.mirrorId)
    await this.deps.stopWork(record, 'taken')
    const next = { ...record, turn: null, holderMachineId: bot.holderMachineId }
    // Before the turn is forgotten here, so a crash in between saves the unsynced work again.
    await this.deps.turnTaken(record, bot.holderMachineId)
    await this.deps.records.put(next)
  }

  private shouldClaim(record: BotMirrorRecord, bot: BotTurnAnswer, machineId: string): boolean {
    // A host that has copied nothing yet has nothing to go on with.
    if (record.revision === 0) {
      return false
    }
    if (bot.offeredTo === machineId) {
      return true
    }
    if (bot.expiresInMs > 0) {
      return false
    }
    const order = bot.hosts.filter((host) => host.machineId !== bot.holderMachineId)
    const place = order.findIndex((host) => host.machineId === machineId)
    if (place === -1) {
      return false
    }
    const ahead = order
      .slice(0, place)
      .filter((host) => host.seenMsAgo !== null && host.seenMsAgo < HOST_AWAKE_MS)
    const since = this.expiredSince(record.mirrorId)
    return ahead.length === 0 || this.now() - since >= ahead.length * BOT_TURN_ORDER_GRACE_MS
  }

  private readonly expired = new Map<string, number>()

  private expiredSince(mirrorId: string): number {
    const since = this.expired.get(mirrorId) ?? this.now()
    this.expired.set(mirrorId, since)
    return since
  }

  private async claim(
    record: BotMirrorRecord,
    bot: BotTurnAnswer,
    machineId: string
  ): Promise<void> {
    const askedAt = this.now()
    const answer = await this.deps.cloud.claim(machineId, record.mirrorId, bot.turn)
    if (answer.status !== 'ok') {
      return
    }
    this.expired.delete(record.mirrorId)
    this.known.set(record.mirrorId, { answer: answer.value.bot, at: askedAt })
    if (!answer.value.granted) {
      return
    }
    const next = { ...record, turn: answer.value.bot.turn, holderMachineId: machineId }
    await this.deps.records.put(next)
    this.safeUntil.set(record.mirrorId, askedAt + bot.takeoverAfterMs - BOT_TURN_STOP_MARGIN_MS)
    this.hold(next, null)
    await this.deps.tookOver(next, bot.holderMachineId, bot.offeredTo === machineId)
  }

  /** Offers this host's turn to another; the bot stops here first, so the two never overlap. */
  async handOver(mirrorId: string, to: string): Promise<void> {
    const record = this.deps.records.get(mirrorId)
    if (!record || record.turn === null || this.holds.get(mirrorId) !== null) {
      throw new Error('bot_turn_not_here')
    }
    this.hold(record, 'handing-over')
    try {
      await this.deps.stopWork(record, 'handing-over')
      const current = await this.deps.refreshRevision(record, true)
      const answer = await this.deps.cloud.offer(
        await this.deps.machineId(),
        mirrorId,
        current.turn ?? record.turn,
        to
      )
      if (answer.status !== 'ok') {
        throw new Error(answer.status === 'failed' ? answer.error : 'topo_cloud_signed_out')
      }
    } catch (error) {
      this.hold(record, null)
      throw error
    }
    this.deps.changed()
  }

  private async stopExpired(): Promise<void> {
    for (const record of this.deps.records.list()) {
      const until = this.safeUntil.get(record.mirrorId)
      if (until !== undefined && this.now() >= until) {
        this.safeUntil.delete(record.mirrorId)
        if (this.holds.get(record.mirrorId) === null) {
          this.hold(record, 'offline')
          await this.deps.stopWork(record, 'offline')
          this.deps.changed()
        }
      }
    }
  }

  private hold(record: BotMirrorRecord, hold: BotTurnHold | null): void {
    this.holds.set(record.mirrorId, hold)
    this.deps.setHold(record.botId, hold)
  }

  /** The bot stopped living on several hosts; it works here again only if this host had the turn. */
  forget(record: BotMirrorRecord): void {
    this.known.delete(record.mirrorId)
    this.holds.delete(record.mirrorId)
    this.safeUntil.delete(record.mirrorId)
    this.expired.delete(record.mirrorId)
    this.deps.setHold(record.botId, null)
  }
}
