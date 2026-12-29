// A bot that lives on several of the account's hosts, wired to this runtime: its turn, its copy, the
// takeover and what the owner hears about each.
import { randomUUID } from 'node:crypto'
import type { Bot } from '../../shared/bot-types'
import {
  BOT_MIRROR_DEFAULT_TAKEOVER_MS,
  BOT_MIRROR_METHODS,
  type BotMirrorComputer,
  type BotMirrorStatus,
  type BotMirrorView
} from '../../shared/bot-mirror/bot-mirror-contract'
import type { BotTurnsCloud } from '../../shared/bot-mirror/bot-turns-cloud-contract'
import type { TopoRuntimeService } from '../runtime/topo-runtime'
import { botHomeFolder } from '../bots/workspaces/bot-home'
import { setBotTurnHold, type BotTurnHold } from '../bots/bot-turn-gate'
import { releaseHeldBotMail } from '../bots/chats/bot-paused-mail'
import { deliverBotCode } from './bot-mirror-code-delivery'
import { BotMirrorReceiver } from './bot-mirror-receiver'
import { BotMirrorRecords, type BotMirrorRecord } from './bot-mirror-records'
import { BotMirrorSender } from './bot-mirror-sender'
import { BotTurnKeeper } from './bot-turn-keeper'
import { botWorking, readBotActivity, readBotCode, stopBotTurns } from './bot-mirror-runtime-reads'
import { startTakeover, yieldTurn, type BotTurnNoticeContext } from './bot-mirror-turn-notices'
import { botMirrorView } from './bot-mirror-view'

export type BotMirrorHostDirectory = {
  /** This host's account machine id. */
  machineId: () => Promise<string>
  /** The account's other hosts as the cloud lists them. */
  devices: () => readonly { machineId: string; label: string; online: boolean; self: boolean }[]
  /** The paired server a machine is, or null while it isn't linked. */
  environmentOf: (machineId: string) => Promise<string | null>
}

export type BotMirrorServiceDeps = {
  runtime: TopoRuntimeService
  userDataPath: string
  hosts: BotMirrorHostDirectory
  cloud: BotTurnsCloud
  cloudEnabled: () => boolean
  machineLabel: () => string
}

const CALL_TIMEOUT_MS = 30_000

export class BotMirrorService {
  readonly records: BotMirrorRecords
  readonly receiver: BotMirrorReceiver
  readonly sender: BotMirrorSender
  readonly keeper: BotTurnKeeper

  constructor(private readonly deps: BotMirrorServiceDeps) {
    const { runtime } = deps
    this.records = new BotMirrorRecords(deps.userDataPath)
    const bot = (botId: string) =>
      runtime.parts.bots.records.list().find((entry) => entry.id === botId)
    const botHome = (entry: Bot) => botHomeFolder(entry)
    this.receiver = new BotMirrorReceiver({
      userDataPath: deps.userDataPath,
      records: this.records,
      machineId: deps.hosts.machineId,
      bots: {
        list: () => runtime.parts.bots.records.list(),
        create: (input) => runtime.parts.bots.records.create(input),
        update: (botId, updates) => runtime.parts.bots.records.update(botId, updates),
        endFirstRun: (botId) => runtime.parts.bots.records.endFirstRun(botId)
      },
      botHome,
      heldElsewhere: (botId) => this.setHold(botId, 'elsewhere'),
      copied: () => runtime.parts.bots.notifyBotsChanged({ kinds: ['bot'] })
    })
    let codeCache: {
      at: number
      botId: string
      code: Awaited<ReturnType<typeof readBotCode>>
    } | null = null
    const codeOf = async (entry: Bot, record: BotMirrorRecord) => {
      if (codeCache?.botId !== entry.id || Date.now() - codeCache.at > 5_000) {
        codeCache = {
          at: Date.now(),
          botId: entry.id,
          code: await readBotCode(runtime, entry, record.mirrorId)
        }
      }
      return codeCache.code
    }
    this.sender = new BotMirrorSender({
      userDataPath: deps.userDataPath,
      records: this.records,
      machineId: deps.hosts.machineId,
      holderLabel: deps.machineLabel,
      bot,
      botHome,
      activity: async (entry, record) =>
        readBotActivity(runtime, entry, await codeOf(entry, record).catch(() => [])),
      code: codeOf,
      call: (machineId, method, params, timeoutMs) =>
        this.call(machineId, method, params, timeoutMs),
      sendCode: (machineId, code) =>
        deliverBotCode(
          runtime,
          (method, params, timeoutMs) => this.call(machineId, method, params, timeoutMs),
          code
        )
    })
    this.keeper = new BotTurnKeeper({
      cloud: deps.cloud,
      enabled: deps.cloudEnabled,
      machineId: deps.hosts.machineId,
      records: this.records,
      setHold: (botId, hold) => this.setHold(botId, hold),
      working: (record) => {
        const entry = bot(record.botId)
        return entry ? botWorking(runtime, entry) : false
      },
      refreshRevision: (record, holding) =>
        holding ? this.sender.refresh(record) : Promise.resolve(record),
      stopWork: async (record) => {
        const entry = bot(record.botId)
        if (entry) {
          await stopBotTurns(runtime, entry)
        }
      },
      tookOver: (record, from, asked) => startTakeover(this.noticeContext(), record, from, asked),
      turnTaken: (record, by) => yieldTurn(this.noticeContext(), record, by),
      resumed: async (record) => {
        const entry = bot(record.botId)
        if (entry) {
          releaseHeldBotMail(runtime, entry)
        }
      },
      changed: () => runtime.parts.bots.notifyBotsChanged({ kinds: ['bot'] })
    })
  }

  start(): void {
    this.keeper.start()
  }

  stop(): void {
    this.keeper.stop()
  }

  private setHold(botId: string, hold: BotTurnHold | null): void {
    setBotTurnHold(botId, hold)
    this.deps.runtime.parts.bots.notifyBotsChanged({ kinds: ['bot'] })
  }

  private labelOf(machineId: string): string {
    return (
      this.records
        .list()
        .flatMap((record) => record.hosts)
        .find((host) => host.machineId === machineId)?.label ||
      this.deps.hosts.devices().find((device) => device.machineId === machineId)?.label ||
      'another computer'
    )
  }

  async call(machineId: string, method: string, params: unknown, timeoutMs = CALL_TIMEOUT_MS) {
    const environmentId = await this.deps.hosts.environmentOf(machineId)
    if (!environmentId) {
      throw new Error(
        `bot_mirror_host_unlinked: ${this.labelOf(machineId)} is not linked to this one yet.`
      )
    }
    return this.deps.runtime.parts.orchestration.callOrchestrationWorkerServer(
      environmentId,
      method,
      params,
      timeoutMs
    )
  }

  private noticeContext(): BotTurnNoticeContext {
    return {
      runtime: this.deps.runtime,
      here: this.deps.machineLabel(),
      labelOf: (machineId) => this.labelOf(machineId),
      stateFolder: (mirrorId) => this.receiver.stateFolder(mirrorId)
    }
  }

  /** The owner makes a bot live on more hosts; this host keeps the turn. */
  async share(botId: string, others: readonly string[], takeoverAfterMs?: number) {
    const self = await this.deps.hosts.machineId()
    const existing = this.records.ofBot(botId)
    if (existing) {
      return this.setHosts(botId, others, takeoverAfterMs)
    }
    if (!this.deps.runtime.parts.bots.records.list().some((entry) => entry.id === botId)) {
      throw new Error('bot_not_found')
    }
    const hosts = [self, ...others.filter((id) => id !== self)].map((machineId) => ({
      machineId,
      label: machineId === self ? this.deps.machineLabel() : this.labelOf(machineId)
    }))
    const record: BotMirrorRecord = {
      mirrorId: randomUUID(),
      botId,
      hosts,
      takeoverAfterMs: takeoverAfterMs ?? BOT_MIRROR_DEFAULT_TAKEOVER_MS,
      turn: null,
      revision: 0,
      contentHash: null,
      holderMachineId: self
    }
    await this.records.put(record)
    await this.keeper.tick()
    return this.view(record)
  }

  async setHosts(botId: string, others: readonly string[], takeoverAfterMs?: number) {
    const record = this.requireHeldHere(botId)
    const self = await this.deps.hosts.machineId()
    const removed = record.hosts.filter(
      (host) => host.machineId !== self && !others.includes(host.machineId)
    )
    const next = {
      ...record,
      hosts: [self, ...others.filter((id) => id !== self)].map((machineId) => ({
        machineId,
        label: machineId === self ? this.deps.machineLabel() : this.labelOf(machineId)
      })),
      ...(takeoverAfterMs ? { takeoverAfterMs } : {})
    }
    await this.records.put(next)
    for (const host of removed) {
      this.sender.forgetHost(record.mirrorId, host.machineId)
      await this.call(host.machineId, BOT_MIRROR_METHODS.leave, {
        mirrorId: record.mirrorId
      }).catch(() => undefined)
    }
    await this.keeper.tick()
    return this.view(next)
  }

  async unshare(botId: string): Promise<void> {
    const record = this.requireHeldHere(botId)
    const self = await this.deps.hosts.machineId()
    await this.deps.cloud.leave(self, record.mirrorId, record.turn ?? 0)
    for (const host of record.hosts.filter((entry) => entry.machineId !== self)) {
      await this.call(host.machineId, BOT_MIRROR_METHODS.leave, {
        mirrorId: record.mirrorId
      }).catch(() => undefined)
    }
    await this.records.remove(record.mirrorId)
    this.keeper.forget(record)
    this.deps.runtime.parts.bots.notifyBotsChanged({ kinds: ['bot'] })
  }

  /** The owner moves the bot: from the holder it hands over; from any other host it asks the holder. */
  async handOver(botId: string, to: string): Promise<void> {
    const record = this.records.ofBot(botId)
    if (!record) {
      throw new Error('bot_mirror_not_shared')
    }
    if (record.turn !== null) {
      await this.keeper.handOver(record.mirrorId, to)
      return
    }
    const holder = this.keeper.answer(record.mirrorId)?.holderMachineId ?? record.holderMachineId
    if (!holder) {
      throw new Error('bot_mirror_holder_unknown')
    }
    await this.call(holder, BOT_MIRROR_METHODS.askTurn, {
      mirrorId: record.mirrorId,
      machineId: to
    })
  }

  /** Another host asks this holder for the turn on the owner's behalf. */
  async askTurn(mirrorId: string, machineId: string): Promise<void> {
    const record = this.records.get(mirrorId)
    if (!record?.hosts.some((host) => host.machineId === machineId)) {
      throw new Error('bot_mirror_not_a_host')
    }
    await this.keeper.handOver(mirrorId, machineId)
  }

  private requireHeldHere(botId: string): BotMirrorRecord {
    const record = this.records.ofBot(botId)
    if (!record) {
      throw new Error('bot_mirror_not_shared')
    }
    if (record.turn === null && record.revision > 0) {
      throw new Error(
        `bot_mirror_turn_elsewhere: change its hosts on ${this.labelOf(record.holderMachineId ?? '')}, where it runs now.`
      )
    }
    return record
  }

  async computers(): Promise<{ machineId: string | null; computers: BotMirrorComputer[] }> {
    const machineId = await this.deps.hosts.machineId().catch(() => null)
    return { machineId, computers: this.deps.hosts.devices().map((device) => ({ ...device })) }
  }

  async status(): Promise<BotMirrorStatus> {
    const machineId = await this.deps.hosts.machineId().catch(() => null)
    return { machineId, bots: this.records.list().map((record) => this.view(record, machineId)) }
  }

  private view(record: BotMirrorRecord, self: string | null = null): BotMirrorView {
    return botMirrorView({
      record,
      answer: this.keeper.answer(record.mirrorId),
      hold: this.keeper.holdOf(record.mirrorId),
      devices: this.deps.hosts.devices(),
      self,
      copiedAt: this.receiver.lastCopiedAt(record.mirrorId),
      cloudOff: !this.deps.cloudEnabled()
    })
  }
}
