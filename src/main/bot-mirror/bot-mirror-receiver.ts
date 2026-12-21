// A backup host's side of a shared bot: it keeps the bot as the holder last sent it, files staged
// first and moved in only once every one arrived whole, so a cut-off copy never mixes two states.
import { appendFile, mkdir, readFile, rm, stat } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type { Bot } from '../../shared/bot-types'
import type { BotCreateParams, BotHostUpdates } from '../../shared/rpc-contract/bots-params'
import {
  BOT_MIRROR_MAX_FILE_BYTES,
  BOT_MIRROR_STATE_FOLDER,
  type BotMirrorOffer,
  type BotMirrorOfferAnswer
} from '../../shared/bot-mirror/bot-mirror-contract'
import { botMirrorFolder } from './bot-mirror-copy'
import {
  hashOf,
  isCopiedHomePath,
  removeFilesNotIn,
  sha256,
  writeWholeFile
} from './bot-mirror-home-files'
import type { BotMirrorRecords } from './bot-mirror-records'

export type BotMirrorReceiverDeps = {
  userDataPath: string
  records: BotMirrorRecords
  machineId: () => Promise<string>
  bots: {
    list(): Bot[]
    create(input: BotCreateParams): Promise<Bot>
    update(botId: string, updates: BotHostUpdates): Promise<Bot>
    endFirstRun(botId: string): Promise<void>
  }
  botHome: (bot: Bot) => string
  /** A new copy waits here until its holder stops. */
  heldElsewhere: (botId: string) => void
  copied: (mirrorId: string) => void
}

type Pending = { offer: BotMirrorOffer; need: Set<string> }

export class BotMirrorReceiver {
  private readonly pending = new Map<string, Pending>()
  private readonly copiedAt = new Map<string, number>()

  constructor(private readonly deps: BotMirrorReceiverDeps) {}

  lastCopiedAt(mirrorId: string): number | null {
    return this.copiedAt.get(mirrorId) ?? null
  }

  private incoming(mirrorId: string) {
    return join(botMirrorFolder(this.deps.userDataPath, mirrorId), 'incoming')
  }

  /** The folder holding the holder's chat and state as last copied. */
  stateFolder(mirrorId: string) {
    return join(botMirrorFolder(this.deps.userDataPath, mirrorId), 'state')
  }

  private targetOf(bot: Bot, mirrorId: string, path: string): string {
    return path.startsWith(`${BOT_MIRROR_STATE_FOLDER}/`)
      ? join(
          this.stateFolder(mirrorId),
          ...path.slice(BOT_MIRROR_STATE_FOLDER.length + 1).split('/')
        )
      : join(this.deps.botHome(bot), ...path.split('/'))
  }

  async offer(offer: BotMirrorOffer): Promise<BotMirrorOfferAnswer> {
    const self = await this.deps.machineId()
    const { meta } = offer
    if (!meta.hosts.some((host) => host.machineId === self)) {
      throw new Error('bot_mirror_not_a_host: this host is not one of the bot’s hosts.')
    }
    const files = offer.files.filter(
      (file) => file.path.startsWith(`${BOT_MIRROR_STATE_FOLDER}/`) || isCopiedHomePath(file.path)
    )
    let record = this.deps.records.get(meta.mirrorId)
    if (record?.turn !== undefined && record.turn !== null) {
      // A holder that lost its turn while away; it hears so from the cloud.
      throw new Error('bot_mirror_turn_here: this host holds the bot’s turn now.')
    }
    let bot = record && this.deps.bots.list().find((entry) => entry.id === record?.botId)
    if (!record || !bot) {
      bot = await this.deps.bots.create({
        name: offer.settings.name,
        agent: offer.settings.agent,
        ...(offer.settings.launch ? { launch: offer.settings.launch } : {})
      })
      this.deps.heldElsewhere(bot.id)
      await this.deps.bots.endFirstRun(bot.id)
      record = {
        mirrorId: meta.mirrorId,
        botId: bot.id,
        hosts: meta.hosts,
        takeoverAfterMs: meta.takeoverAfterMs,
        turn: null,
        revision: 0,
        contentHash: null,
        holderMachineId: meta.holderMachineId
      }
      await this.deps.records.put(record)
    }
    const need = new Set<string>()
    for (const file of files) {
      if ((await hashOf(this.targetOf(bot, meta.mirrorId, file.path))) !== file.sha256) {
        need.add(file.path)
      }
    }
    await rm(this.incoming(meta.mirrorId), { recursive: true, force: true })
    this.pending.set(meta.mirrorId, { offer: { ...offer, files }, need })
    return { botId: bot.id, need: [...need], contentHash: record.contentHash }
  }

  async file(input: {
    mirrorId: string
    path: string
    offset: number
    contentBase64: string
  }): Promise<{ size: number }> {
    const pending = this.pending.get(input.mirrorId)
    if (!pending?.need.has(input.path)) {
      throw new Error('bot_mirror_not_asked: this file was not asked for; offer the copy again.')
    }
    const target = join(this.incoming(input.mirrorId), ...input.path.split('/'))
    await mkdir(dirname(target), { recursive: true })
    const size = (await stat(target).catch(() => null))?.size ?? 0
    if (size !== input.offset) {
      throw new Error(`bot_mirror_out_of_order: expected offset ${size}.`)
    }
    const bytes = Buffer.from(input.contentBase64, 'base64')
    if (size + bytes.length > BOT_MIRROR_MAX_FILE_BYTES) {
      throw new Error('bot_mirror_file_too_large')
    }
    await appendFile(target, bytes)
    return { size: size + bytes.length }
  }

  async settle(input: { mirrorId: string; revision: number; contentHash: string }) {
    const pending = this.pending.get(input.mirrorId)
    const record = this.deps.records.get(input.mirrorId)
    if (
      !pending ||
      !record ||
      pending.offer.revision !== input.revision ||
      pending.offer.contentHash !== input.contentHash
    ) {
      throw new Error('bot_mirror_not_offered: offer the copy again.')
    }
    const bot = this.deps.bots.list().find((entry) => entry.id === record.botId)
    if (!bot) {
      throw new Error('bot_not_found')
    }
    const staged = new Map<string, Buffer>()
    for (const file of pending.offer.files.filter((entry) => pending.need.has(entry.path))) {
      const bytes = await readFile(join(this.incoming(input.mirrorId), ...file.path.split('/')))
      if (sha256(bytes) !== file.sha256) {
        throw new Error(`bot_mirror_incomplete: ${file.path} did not arrive whole.`)
      }
      staged.set(file.path, bytes)
    }
    for (const [path, bytes] of staged) {
      await writeWholeFile(this.targetOf(bot, input.mirrorId, path), bytes)
    }
    await removeFilesNotIn(
      this.deps.botHome(bot),
      new Set(pending.offer.files.map((file) => file.path))
    )
    const { name, ...settings } = pending.offer.settings
    const nameFree = !this.deps.bots
      .list()
      .some((entry) => entry.id !== bot.id && entry.name.toLowerCase() === name.toLowerCase())
    await this.deps.bots.update(bot.id, { ...settings, ...(nameFree ? { name } : {}) })
    await this.deps.records.put({
      ...record,
      hosts: pending.offer.meta.hosts,
      takeoverAfterMs: pending.offer.meta.takeoverAfterMs,
      holderMachineId: pending.offer.meta.holderMachineId,
      revision: input.revision,
      contentHash: input.contentHash
    })
    this.pending.delete(input.mirrorId)
    await rm(this.incoming(input.mirrorId), { recursive: true, force: true })
    this.copiedAt.set(input.mirrorId, Date.now())
    this.deps.copied(input.mirrorId)
    return { revision: input.revision }
  }

  /** The holder took this host off the bot's list: the bot stays, paused, as a bot of its own. */
  async leave(mirrorId: string): Promise<Bot | null> {
    const record = this.deps.records.get(mirrorId)
    if (!record || record.turn !== null) {
      return null
    }
    await this.deps.records.remove(mirrorId)
    this.pending.delete(mirrorId)
    return this.deps.bots.update(record.botId, { paused: true })
  }
}
