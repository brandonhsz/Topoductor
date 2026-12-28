import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import { lazyZodSchema } from '../../../shared/schema/lazy-zod-schema'
import type { SystemDictationHistoryEntry } from '../../../shared/speech/dictation/system-dictation-types'
import { durableWriteTempPath, writeFileDurable } from '../../filesystem/durable-file-write'
import { getCanonicalUserDataPath } from '../../persistence/loading-store/user-data-path'

const MAX_ENTRIES = 500

const Entries = lazyZodSchema(() =>
  z.array(z.object({ id: z.string(), at: z.number(), text: z.string(), app: z.string() }))
)

/** What was dictated into other apps, newest first. It stays in one file on this computer. */
export class DictationHistory {
  private queue: Promise<unknown> = Promise.resolve()

  constructor(private readonly path = join(getCanonicalUserDataPath(), 'dictation-history.json')) {}

  list(): Promise<SystemDictationHistoryEntry[]> {
    return this.enqueue(() => this.read())
  }

  add(text: string, app: string): Promise<void> {
    return this.change((entries) =>
      [{ id: randomUUID(), at: Date.now(), text, app }, ...entries].slice(0, MAX_ENTRIES)
    )
  }

  /** Null forgets everything. */
  forget(id: string | null): Promise<void> {
    return this.change((entries) => (id === null ? [] : entries.filter((it) => it.id !== id)))
  }

  private change(
    next: (entries: SystemDictationHistoryEntry[]) => SystemDictationHistoryEntry[]
  ): Promise<void> {
    return this.enqueue(async () => {
      const json = JSON.stringify(next(await this.read()))
      await writeFileDurable(durableWriteTempPath(this.path), this.path, json, 0o600)
    })
  }

  private async read(): Promise<SystemDictationHistoryEntry[]> {
    try {
      return Entries.parse(JSON.parse(await readFile(this.path, 'utf8')))
    } catch {
      // Missing on first use; a damaged file starts over rather than breaking dictation.
      return []
    }
  }

  private enqueue<T>(step: () => Promise<T>): Promise<T> {
    const done = this.queue.then(step)
    this.queue = done.catch(() => undefined)
    return done
  }
}
