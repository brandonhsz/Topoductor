// The holder's side of a shared bot: after each change it sends every other host what changed, one
// host at a time each, and its workspaces' code under refs those hosts keep.
import { readFile } from 'node:fs/promises'
import type { Bot } from '../../shared/bot-types'
import {
  BOT_MIRROR_CHUNK_BYTES,
  BOT_MIRROR_METHODS,
  BotMirrorOfferAnswerSchema
} from '../../shared/bot-mirror/bot-mirror-contract'
import type { WorktreeSnapshot } from '../../shared/code-handoff/worktree-snapshot'
import { buildBotMirrorCopy, type BotMirrorActivity, type BotMirrorCopy } from './bot-mirror-copy'
import type { BotMirrorRecord, BotMirrorRecords } from './bot-mirror-records'

/** A workspace's code as the holder has it now. */
export type BotMirrorCode = { label: string; repoId: string; snapshot: WorktreeSnapshot }

export type BotMirrorSenderDeps = {
  userDataPath: string
  records: BotMirrorRecords
  machineId: () => Promise<string>
  holderLabel: () => string
  bot: (botId: string) => Bot | undefined
  botHome: (bot: Bot) => string
  activity: (bot: Bot, record: BotMirrorRecord) => Promise<BotMirrorActivity>
  code: (bot: Bot, record: BotMirrorRecord) => Promise<BotMirrorCode[]>
  /** Throws when the host can't be reached. */
  call: (machineId: string, method: string, params: unknown, timeoutMs?: number) => Promise<unknown>
  sendCode: (machineId: string, code: BotMirrorCode) => Promise<void>
}

const OFFER_TIMEOUT_MS = 60_000

export class BotMirrorSender {
  private readonly sent = new Map<string, string>()
  private readonly sentCode = new Map<string, string>()
  private readonly sending = new Map<string, Promise<void>>()
  private readonly reached = new Map<string, number>()

  constructor(private readonly deps: BotMirrorSenderDeps) {}

  /** When each host last took a copy, by `mirrorId:machineId`. */
  lastReached(mirrorId: string, machineId: string): number | null {
    return this.reached.get(`${mirrorId}:${machineId}`) ?? null
  }

  /** The bot's newest copy, a new revision when it changed; the sends run behind. */
  async refresh(record: BotMirrorRecord): Promise<BotMirrorRecord> {
    const bot = this.deps.bot(record.botId)
    if (!bot) {
      return record
    }
    const copy = await buildBotMirrorCopy({
      userDataPath: this.deps.userDataPath,
      record,
      bot,
      home: this.deps.botHome(bot),
      holderLabel: this.deps.holderLabel(),
      activity: await this.deps.activity(bot, record)
    })
    let current = record
    if (copy.contentHash !== record.contentHash || record.revision === 0) {
      current = { ...record, revision: record.revision + 1, contentHash: copy.contentHash }
      await this.deps.records.put(current)
    }
    const self = await this.deps.machineId()
    for (const host of current.hosts) {
      if (host.machineId !== self) {
        this.sendBehind(current, copy, bot, host.machineId, self)
      }
    }
    return current
  }

  /** Resolves once every send started so far has ended. */
  async settled(): Promise<void> {
    await Promise.all(this.sending.values())
  }

  private sendBehind(
    record: BotMirrorRecord,
    copy: BotMirrorCopy,
    bot: Bot,
    machineId: string,
    self: string
  ): void {
    const key = `${record.mirrorId}:${machineId}`
    if (this.sending.has(key)) {
      return
    }
    const run = this.sendTo(record, copy, bot, machineId, self)
      .catch((error: unknown) => {
        this.sent.delete(key)
        console.warn(`[bot-mirror] could not copy ${bot.name} to another host yet`, error)
      })
      .finally(() => this.sending.delete(key))
    this.sending.set(key, run)
  }

  private async sendTo(
    record: BotMirrorRecord,
    copy: BotMirrorCopy,
    bot: Bot,
    machineId: string,
    self: string
  ): Promise<void> {
    const key = `${record.mirrorId}:${machineId}`
    await this.sendCodeTo(record, bot, machineId)
    if (this.sent.get(key) === copy.contentHash) {
      return
    }
    const answer = BotMirrorOfferAnswerSchema.parse(
      await this.deps.call(
        machineId,
        BOT_MIRROR_METHODS.offer,
        {
          meta: {
            mirrorId: record.mirrorId,
            hosts: record.hosts,
            takeoverAfterMs: record.takeoverAfterMs,
            holderMachineId: self
          },
          settings: copy.settings,
          revision: record.revision,
          contentHash: copy.contentHash,
          files: copy.files
        },
        OFFER_TIMEOUT_MS
      )
    )
    for (const path of answer.need) {
      await this.sendFile(record.mirrorId, machineId, path, copy.sourceOf(path))
    }
    await this.deps.call(machineId, BOT_MIRROR_METHODS.settle, {
      mirrorId: record.mirrorId,
      revision: record.revision,
      contentHash: copy.contentHash
    })
    this.sent.set(key, copy.contentHash)
    this.reached.set(key, Date.now())
  }

  private async sendCodeTo(record: BotMirrorRecord, bot: Bot, machineId: string) {
    for (const code of await this.deps.code(bot, record).catch(() => [])) {
      const key = `${record.mirrorId}:${machineId}:${code.label}`
      if (this.sentCode.get(key) === code.snapshot.commit) {
        continue
      }
      await this.deps
        .sendCode(machineId, code)
        .then(() => this.sentCode.set(key, code.snapshot.commit))
        .catch((error: unknown) =>
          console.warn(`[bot-mirror] ${code.label} was not copied to another host`, error)
        )
    }
  }

  private async sendFile(mirrorId: string, machineId: string, path: string, source: string) {
    const bytes = await readFile(source)
    for (let offset = 0; offset === 0 || offset < bytes.length;) {
      const end = Math.min(bytes.length, offset + BOT_MIRROR_CHUNK_BYTES)
      await this.deps.call(machineId, BOT_MIRROR_METHODS.file, {
        mirrorId,
        path,
        offset,
        contentBase64: bytes.toString('base64', offset, end)
      })
      if (end === bytes.length) {
        return
      }
      offset = end
    }
  }

  forgetHost(mirrorId: string, machineId: string): void {
    this.sent.delete(`${mirrorId}:${machineId}`)
  }
}
