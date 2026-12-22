// The bots this host shares with others of the account, and the turn it last held of each. Read whole
// at startup, before anything can run, so a bot whose turn may have moved starts held.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { z } from 'zod'
import { lazyZodSchema } from '../../shared/schema/lazy-zod-schema'
import { writeSecureFileAsync } from '../../shared/secure-storage/secure-file-async-write'
import { isMissingFileError } from '../runtime/rpc/server/pairing/device-registry-corruption'

export const BOT_MIRRORS_FILENAME = 'bot-mirrors.json' // bot-turn-gate.ts reads it at startup too

const RecordSchema = lazyZodSchema(() =>
  z.object({
    mirrorId: z.uuid(),
    botId: z.string().min(1),
    /** Takeover order, this host included. */
    hosts: z.array(z.object({ machineId: z.string().min(1), label: z.string() })).max(16),
    takeoverAfterMs: z.number().int().positive(),
    /** The turn this host holds; null while another does. */
    turn: z.number().int().positive().nullable(),
    /** The newest state this host has: its own while it holds the turn, else the newest it copied. */
    revision: z.number().int().nonnegative(),
    contentHash: z.string().nullable(),
    /** The holder this host last heard of. */
    holderMachineId: z.string().nullable()
  })
)
export type BotMirrorRecord = z.infer<typeof RecordSchema>

const FileSchema = lazyZodSchema(() => z.object({ v: z.literal(1), bots: z.array(RecordSchema) }))

export class BotMirrorRecords {
  private readonly records = new Map<string, BotMirrorRecord>()
  private readonly path: string
  private writes: Promise<void> = Promise.resolve()

  constructor(userDataPath: string) {
    this.path = join(userDataPath, BOT_MIRRORS_FILENAME)
    try {
      for (const record of FileSchema.parse(JSON.parse(readFileSync(this.path, 'utf8'))).bots) {
        this.records.set(record.mirrorId, record)
      }
    } catch (error) {
      if (!isMissingFileError(error)) {
        throw error
      }
    }
  }

  list(): BotMirrorRecord[] {
    return [...this.records.values()]
  }

  get(mirrorId: string): BotMirrorRecord | undefined {
    return this.records.get(mirrorId)
  }

  ofBot(botId: string): BotMirrorRecord | undefined {
    return this.list().find((record) => record.botId === botId)
  }

  /** Resolves once on disk: a turn must be durable before the host acts on it. */
  put(record: BotMirrorRecord): Promise<void> {
    this.records.set(record.mirrorId, record)
    return this.persist()
  }

  remove(mirrorId: string): Promise<void> {
    this.records.delete(mirrorId)
    return this.persist()
  }

  private persist(): Promise<void> {
    const contents = JSON.stringify({ v: 1, bots: this.list() })
    const write = this.writes.then(async () => {
      await writeSecureFileAsync(this.path, contents, { durable: true })
    })
    this.writes = write.catch((error: unknown) => {
      console.warn('[bot-mirror] saving the shared bots failed', error)
    })
    return write
  }
}
