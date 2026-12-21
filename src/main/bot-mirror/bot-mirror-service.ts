// A bot that lives on several of the account's hosts, wired to this runtime: its turn, its copy, the
// takeover and what the owner hears about each.
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import type { Bot } from '../../shared/bot-types'
import { folderWorkspaceKey } from '../../shared/workspace/identity/workspace-scope'
import {
  BOT_MIRROR_CHAT_FILE,
  BOT_MIRROR_DEFAULT_TAKEOVER_MS,
  BOT_MIRROR_METHODS,
  type BotMirrorStatus,
  type BotMirrorView
} from '../../shared/bot-mirror/bot-mirror-contract'
import type { BotTurnsCloud } from '../../shared/bot-mirror/bot-turns-cloud-contract'
import { readServerRepos, selectMatchingServerRepo } from '../../shared/repository/server-repo-match'
import type { TopoRuntimeService } from '../runtime/topo-runtime'
import { botHomeFolder } from '../bots/bot-home'
import { setBotTurnHold, type BotTurnHold } from '../bots/bot-turn-gate'
import { releaseHeldBotMail } from '../bots/bot-paused-mail'
import { runtimeBotChats } from '../bots/bot-chat-session'
import { sendSnapshot } from '../code-handoff/code-send'
import { BotMirrorReceiver } from './bot-mirror-receiver'
import { BotMirrorRecords, type BotMirrorRecord } from './bot-mirror-records'
import { BotMirrorSender } from './bot-mirror-sender'
import { BotTurnKeeper } from './bot-turn-keeper'
import {
  botWorking,
  readBotCode,
  readHomeChat,
  readOpenItems,
  stopBotTurns
} from './bot-mirror-runtime-reads'
import { readCopiedState, takeoverMessage } from './bot-mirror-takeover'
import { keepUnsyncedWork } from './bot-mirror-unsynced-work'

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
    const bot = (botId: string) => runtime.bots.list().find((entry) => entry.id === botId)
    const botHome = (entry: Bot) => botHomeFolder(entry)
    this.receiver = new BotMirrorReceiver({
      userDataPath: deps.userDataPath,
      records: this.records,
      machineId: deps.hosts.machineId,
      bots: {
        list: () => runtime.bots.list(),
        create: (input) => runtime.bots.create(input),
        update: (botId, updates) => runtime.bots.update(botId, updates),
        endFirstRun: (botId) => runtime.bots.endFirstRun(botId)
      },
      botHome,
      heldElsewhere: (botId) => this.setHold(botId, 'elsewhere'),
      copied: () => runtime.notifyBotsChanged({ kinds: ['bot'] })
    })
    let codeCache: { at: number; botId: string; code: Awaited<ReturnType<typeof readBotCode>> } | null =
      null
    const codeOf = async (entry: Bot, record: BotMirrorRecord) => {
      if (codeCache?.botId !== entry.id || Date.now() - codeCache.at > 5_000) {
        codeCache = { at: Date.now(), botId: entry.id, code: await readBotCode(runtime, entry, record.mirrorId) }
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
      activity: async (entry, record) => {
        const [{ chat, lastAsk }, items, code] = await Promise.all([
          readHomeChat(entry).catch(() => ({ chat: null, lastAsk: null })),
          readOpenItems(runtime, entry).catch(() => []),
          codeOf(entry, record).catch(() => [])
        ])
        return {
          chat,
          lastAsk,
          working: botWorking(runtime, entry),
          items,
          work: code.map((work) => ({
            name: work.name,
            repo: work.repo,
            branch: work.branch,
            commit: work.snapshot.commit,
            uncommitted: work.snapshot.uncommitted.slice(0, 200),
            receivedRef: work.ref
          }))
        }
      },
      code: codeOf,
      call: (machineId, method, params, timeoutMs) => this.call(machineId, method, params, timeoutMs),
      sendCode: async (machineId, code) => {
        const local = runtime.listRepos().find((repo) => repo.id === code.repoId)
        if (!local) {
          return
        }
        const selected = selectMatchingServerRepo(
          local,
          readServerRepos(await this.call(machineId, 'repo.list', {}))
        )
        if (!('repo' in selected)) {
          throw new Error(`no single project there matches ${local.displayName}`)
        }
        await sendSnapshot(
          (method, params, timeoutMs) => this.call(machineId, method, params, timeoutMs),
          `id:${selected.repo.id}`,
          code.snapshot,
          code.label
        )
      }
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
      tookOver: (record, from, asked) => this.tookOver(record, from, asked),
      turnTaken: (record, by) => this.turnTaken(record, by),
      resumed: async (record) => {
        const entry = bot(record.botId)
        if (entry) {
          releaseHeldBotMail(runtime, entry)
        }
      },
      changed: () => runtime.notifyBotsChanged({ kinds: ['bot'] })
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
    this.deps.runtime.notifyBotsChanged({ kinds: ['bot'] })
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
      throw new Error(`bot_mirror_host_unlinked: ${this.labelOf(machineId)} is not linked to this one yet.`)
    }
    return this.deps.runtime.callOrchestrationWorkerServer(environmentId, method, params, timeoutMs)
  }

  private notify(bot: Bot, id: string, title: string, body: string): void {
    const runtime = this.deps.runtime
    runtime.dispatchOwnerNotice(
      {
        id: `bot-mirror:${bot.id}:${id}`,
        title,
        body,
        worktreeId: folderWorkspaceKey(bot.folderWorkspaceId),
        botId: bot.id
      },
      runtime.requireStore().getSettings().notifications
    )
  }

  private async tookOver(record: BotMirrorRecord, from: string, asked: boolean): Promise<void> {
    const runtime = this.deps.runtime
    const bot = runtime.bots.list().find((entry) => entry.id === record.botId)
    if (!bot) {
      return
    }
    releaseHeldBotMail(runtime, bot)
    const here = this.deps.machineLabel()
    const stateFolder = this.receiver.stateFolder(record.mirrorId)
    const state = await readCopiedState(stateFolder)
    const chatPath =
      record.revision > 0 ? join(stateFolder, ...BOT_MIRROR_CHAT_FILE.split('/').slice(1)) : null
    const chats = runtimeBotChats(runtime)
    await chats.reset(bot.id, 'owner')
    await chats.sendToChat(
      bot.id,
      'owner',
      takeoverMessage({ from: this.labelOf(from), here, asked, state, chatPath }),
      'bot-created'
    )
    this.notify(
      bot,
      `took-over:${record.turn}`,
      `${here} retomó el trabajo de ${bot.name}`,
      asked
        ? `Sigue en ${here}, como pediste.`
        : `${this.labelOf(from)} dejó de responder; ${bot.name} sigue desde el último paso en ${here}.`
    )
  }

  private async turnTaken(record: BotMirrorRecord, by: string): Promise<void> {
    const runtime = this.deps.runtime
    const bot = runtime.bots.list().find((entry) => entry.id === record.botId)
    if (!bot) {
      return
    }
    const kept = await keepUnsyncedWork(runtime, bot, record, this.deps.machineLabel()).catch(
      (error: unknown) => {
        console.warn('[bot-mirror] keeping the unsynced work failed', error)
        return []
      }
    )
    this.notify(
      bot,
      `taken:${record.turn}`,
      `${bot.name} sigue en ${this.labelOf(by)}`,
      kept.length > 0
        ? `Mientras no había conexión, ${this.labelOf(by)} tomó el turno. El trabajo sin copiar quedó en ${kept.join(', ')}.`
        : `${this.labelOf(by)} tomó el turno mientras este equipo no respondía. Aquí queda como respaldo.`
    )
  }

  /** The owner makes a bot live on more hosts; this host keeps the turn. */
  async share(botId: string, others: readonly string[], takeoverAfterMs?: number) {
    const self = await this.deps.hosts.machineId()
    const existing = this.records.ofBot(botId)
    if (existing) {
      return this.setHosts(botId, others, takeoverAfterMs)
    }
    if (!this.deps.runtime.bots.list().some((entry) => entry.id === botId)) {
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
      await this.call(host.machineId, BOT_MIRROR_METHODS.leave, { mirrorId: record.mirrorId }).catch(
        () => undefined
      )
    }
    await this.keeper.tick()
    return this.view(next)
  }

  async unshare(botId: string): Promise<void> {
    const record = this.requireHeldHere(botId)
    const self = await this.deps.hosts.machineId()
    await this.deps.cloud.leave(self, record.mirrorId, record.turn ?? 0)
    for (const host of record.hosts.filter((entry) => entry.machineId !== self)) {
      await this.call(host.machineId, BOT_MIRROR_METHODS.leave, { mirrorId: record.mirrorId }).catch(
        () => undefined
      )
    }
    await this.records.remove(record.mirrorId)
    this.keeper.forget(record)
    this.deps.runtime.notifyBotsChanged({ kinds: ['bot'] })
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
    await this.call(holder, BOT_MIRROR_METHODS.askTurn, { mirrorId: record.mirrorId, machineId: to })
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

  async status(): Promise<BotMirrorStatus> {
    const machineId = await this.deps.hosts.machineId().catch(() => null)
    return { machineId, bots: this.records.list().map((record) => this.view(record, machineId)) }
  }

  private view(record: BotMirrorRecord, self: string | null = null): BotMirrorView {
    const answer = this.keeper.answer(record.mirrorId)
    const devices = new Map(this.deps.hosts.devices().map((device) => [device.machineId, device]))
    const hold = this.keeper.holdOf(record.mirrorId)
    const holder = answer?.holderMachineId ?? record.holderMachineId
    return {
      botId: record.botId,
      mirrorId: record.mirrorId,
      takeoverAfterMs: record.takeoverAfterMs,
      holderMachineId: holder,
      here: hold === null ? 'working' : hold,
      revision: answer?.revision ?? record.revision,
      copiedAt: this.receiver.lastCopiedAt(record.mirrorId),
      cloudOff: !this.deps.cloudEnabled(),
      hosts: record.hosts.map((host) => {
        const seen = answer?.hosts.find((entry) => entry.machineId === host.machineId)
        const synced = host.machineId === holder ? (answer?.revision ?? record.revision) : (seen?.syncedRevision ?? null)
        const online =
          host.machineId === self ? true : (devices.get(host.machineId)?.online ?? null)
        return {
          ...host,
          label: devices.get(host.machineId)?.label ?? host.label,
          self: host.machineId === self,
          holder: host.machineId === holder,
          online,
          syncedRevision: synced,
          ready: online === true && (synced ?? 0) > 0
        }
      })
    }
  }
}
