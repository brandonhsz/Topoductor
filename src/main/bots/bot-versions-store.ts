// Each bot's saved versions, one file per bot in Topo's data folder, so its own tools can't rewrite them.
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { z } from 'zod'
import {
  BOT_VERSIONS_KEPT,
  type BotVersion,
  type BotVersionAuthor,
  type BotVersionPart,
  BotVersionSchema
} from '../../shared/bots/bot-versions'
import { redactSecretLike } from '../../shared/crash-reporting/crash-report-redaction'
import { getProfileUserDataPath } from '../topo-profiles/profile-storage-paths'
import { botMemoryHistoryFiles, type BotMemoryHistoryIo } from './soul-memory/bot-memory-history'

export type BotVersionsIo = Pick<BotMemoryHistoryIo, 'read' | 'write'>

export const botVersionFiles = (): BotVersionsIo =>
  botMemoryHistoryFiles(() => join(getProfileUserDataPath(), 'bot-versions'))

export type BotVersionsStore = {
  /** Saves `text` as the part's newest version unless it already is; the saved one, or null. */
  record: (
    botId: string,
    part: BotVersionPart,
    text: string,
    by: BotVersionAuthor
  ) => Promise<BotVersion | null>
  /** Newest first. */
  list: (botId: string) => Promise<BotVersion[]>
  /** The bot was deleted: its versions go too. */
  removed: (botId: string) => Promise<void>
}

export function createBotVersionsStore(
  io: BotVersionsIo = botVersionFiles(),
  now: () => number = Date.now
): BotVersionsStore {
  // Each bot's reads and writes run one at a time, in the order asked.
  const queues = new Map<string, Promise<unknown>>()
  const queued = <T>(botId: string, task: () => Promise<T>): Promise<T> => {
    const run = (queues.get(botId) ?? Promise.resolve()).then(task)
    const tail = run.catch(() => {})
    queues.set(botId, tail)
    void tail.then(() => {
      if (queues.get(botId) === tail) {
        queues.delete(botId)
      }
    })
    return run
  }
  // Rejects for a file it can't read or parse, so no write replaces versions it never saw.
  const read = async (botId: string): Promise<BotVersion[]> => {
    const text = await io.read(botId)
    return text === null ? [] : z.array(BotVersionSchema).parse(JSON.parse(text))
  }
  return {
    record: (botId, part, text, by) =>
      queued(botId, async () => {
        const versions = await read(botId)
        const clean = redactSecretLike(text)
        if (versions.find((version) => version.part === part)?.text === clean) {
          return null
        }
        const version: BotVersion = {
          id: randomUUID(),
          at: now(),
          part,
          by,
          text: clean,
          restorable: clean === text
        }
        const kept = [version, ...versions].filter(
          (entry, index, all) =>
            all.slice(0, index).filter((other) => other.part === entry.part).length <
            BOT_VERSIONS_KEPT
        )
        await io.write(botId, JSON.stringify(kept))
        return version
      }),
    list: (botId) => queued(botId, () => read(botId)),
    removed: (botId) => queued(botId, () => io.write(botId, null))
  }
}
