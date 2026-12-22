// What a bot's copy is on the host holding its turn: its settings, home files and the state the holder
// writes for it (chat, work, items). The hash names one copy, so an unchanged bot sends nothing.
import { createHash } from 'node:crypto'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { Bot } from '../../shared/bot-types'
import {
  BOT_MIRROR_CHAT_FILE,
  BOT_MIRROR_STATE_FILE,
  BotMirrorSettingsSchema,
  type BotMirrorFile,
  type BotMirrorItem,
  type BotMirrorSettings,
  type BotMirrorState,
  type BotMirrorWork
} from '../../shared/bot-mirror/bot-mirror-contract'
import { describeFiles, listHomeFiles } from './bot-mirror-home-files'
import type { BotMirrorRecord } from './bot-mirror-records'

export type BotMirrorCopy = {
  settings: BotMirrorSettings
  /** Home files by home path, state files under .mirror/. */
  files: BotMirrorFile[]
  contentHash: string
  /** Where each file is read from on this host. */
  sourceOf: (path: string) => string
}

export type BotMirrorActivity = {
  chat: string | null
  lastAsk: string | null
  working: boolean
  work: BotMirrorWork[]
  items: BotMirrorItem[]
}

export const botMirrorFolder = (userDataPath: string, mirrorId: string) =>
  join(userDataPath, 'bot-mirrors', mirrorId)

export function botMirrorSettings(bot: Bot): BotMirrorSettings {
  return BotMirrorSettingsSchema.parse(bot)
}

export async function buildBotMirrorCopy(input: {
  userDataPath: string
  record: BotMirrorRecord
  bot: Bot
  home: string
  holderLabel: string
  activity: BotMirrorActivity
}): Promise<BotMirrorCopy> {
  const { record, home, activity } = input
  const out = join(botMirrorFolder(input.userDataPath, record.mirrorId), 'out')
  await rm(out, { recursive: true, force: true })
  await mkdir(join(out, '.mirror'), { recursive: true })
  const state: BotMirrorState = {
    holderLabel: input.holderLabel,
    // Not the time: a copy that changed nothing must hash the same.
    capturedAt: 0,
    working: activity.working,
    lastAsk: activity.lastAsk,
    work: activity.work,
    items: activity.items
  }
  const statePaths = [BOT_MIRROR_STATE_FILE]
  await writeFile(join(out, ...BOT_MIRROR_STATE_FILE.split('/')), JSON.stringify(state, null, 2))
  if (activity.chat) {
    await writeFile(join(out, ...BOT_MIRROR_CHAT_FILE.split('/')), activity.chat)
    statePaths.push(BOT_MIRROR_CHAT_FILE)
  }
  const files = [
    ...(await describeFiles(home, await listHomeFiles(home))),
    ...(await describeFiles(out, statePaths))
  ]
  const settings = botMirrorSettings(input.bot)
  const contentHash = createHash('sha256')
    .update(
      JSON.stringify({
        settings,
        files,
        hosts: record.hosts.map((host) => host.machineId),
        takeoverAfterMs: record.takeoverAfterMs
      })
    )
    .digest('hex')
  return {
    settings,
    files,
    contentHash,
    sourceOf: (path) => join(path.startsWith('.mirror/') ? out : home, ...path.split('/'))
  }
}
