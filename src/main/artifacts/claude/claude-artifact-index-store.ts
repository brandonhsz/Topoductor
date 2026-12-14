import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type {
  ClaudeArtifactChange,
  ClaudeArtifactChangesPage,
  ClaudeArtifactListPage,
  ClaudeArtifactRecord
} from '../../../shared/artifacts/claude-artifacts'
import { errnoCodeOrUnknown } from '../../../shared/errors/errno-code'
import { writeDurableSecureJsonFile } from '../../../shared/secure-storage/secure-file'
import { getTopoProfileDirectory } from '../../topo-profiles/profile-storage-paths'
import { jsonFields } from './claude-artifact-json-fields'

// The host's catalog of Claude artifacts, one JSON file per Topo profile, plus a change log for pollers.

type ClaudeArtifactIndexFile = { version: 1; records: Record<string, ClaudeArtifactRecord> }

export type ClaudeArtifactIndexStoreOptions = {
  userDataPath: string
  maxRecords?: number
  maxChanges?: number
  pageSize?: number
}

const DEFAULT_MAX_RECORDS = 2_000
const DEFAULT_MAX_CHANGES = 500
const DEFAULT_PAGE_SIZE = 50

function isStoredRecord(value: unknown): value is ClaudeArtifactRecord {
  const record = jsonFields(value)
  return (
    record !== null &&
    typeof record.id === 'string' &&
    typeof record.artifactUrl === 'string' &&
    (record.renderMode === 'topo-copy' || record.renderMode === 'claude-viewer') &&
    jsonFields(record.origin) !== null &&
    Array.isArray(record.versions) &&
    record.versions.every((entry: unknown) => {
      const version = jsonFields(entry)
      return typeof version?.versionId === 'string' && jsonFields(version.snapshot) !== null
    }) &&
    typeof record.createdAt === 'string' &&
    typeof record.updatedAt === 'string'
  )
}

function newestFirst(a: ClaudeArtifactRecord, b: ClaudeArtifactRecord): number {
  if (a.updatedAt !== b.updatedAt) {
    return a.updatedAt < b.updatedAt ? 1 : -1
  }
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0
}

function cursorFor(record: ClaudeArtifactRecord): string {
  return Buffer.from(JSON.stringify([record.updatedAt, record.id])).toString('base64url')
}

function readCursor(cursor: string | undefined): { updatedAt: string; id: string } | null {
  if (!cursor) {
    return null
  }
  try {
    const parsed: unknown = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'))
    return Array.isArray(parsed) && typeof parsed[0] === 'string' && typeof parsed[1] === 'string'
      ? { updatedAt: parsed[0], id: parsed[1] }
      : null
  } catch {
    return null
  }
}

export class ClaudeArtifactIndexStore {
  private readonly userDataPath: string
  private readonly maxRecords: number
  private readonly maxChanges: number
  private readonly pageSize: number
  private readonly cache = new Map<string, Promise<Map<string, ClaudeArtifactRecord>>>()
  private changeLog: ClaudeArtifactChange[] = []
  private seq = 0

  constructor(options: ClaudeArtifactIndexStoreOptions) {
    this.userDataPath = options.userDataPath
    this.maxRecords = options.maxRecords ?? DEFAULT_MAX_RECORDS
    this.maxChanges = options.maxChanges ?? DEFAULT_MAX_CHANGES
    this.pageSize = options.pageSize ?? DEFAULT_PAGE_SIZE
  }

  async get(profileId: string, id: string): Promise<ClaudeArtifactRecord | null> {
    return (await this.records(profileId)).get(id) ?? null
  }

  async list(
    profileId: string,
    options: { cursor?: string; worktreeId?: string }
  ): Promise<ClaudeArtifactListPage> {
    const after = readCursor(options.cursor)
    const sorted = [...(await this.records(profileId)).values()]
      .filter((record) => !options.worktreeId || record.origin.worktreeId === options.worktreeId)
      .sort(newestFirst)
    const start = after
      ? sorted.findIndex(
          (record) =>
            record.updatedAt < after.updatedAt ||
            (record.updatedAt === after.updatedAt && record.id > after.id)
        )
      : 0
    const records = start < 0 ? [] : sorted.slice(start, start + this.pageSize)
    const last = records.at(-1)
    return start >= 0 && last && start + this.pageSize < sorted.length
      ? { records, nextCursor: cursorFor(last) }
      : { records }
  }

  /** Stores `record`; returns the oldest records the cap pushed out (their copies need deleting). */
  async save(
    profileId: string,
    record: ClaudeArtifactRecord,
    kind: ClaudeArtifactChange['kind']
  ): Promise<{ evicted: ClaudeArtifactRecord[] }> {
    const records = await this.records(profileId)
    records.set(record.id, record)
    const evicted =
      records.size > this.maxRecords
        ? [...records.values()].sort(newestFirst).slice(this.maxRecords)
        : []
    for (const old of evicted) {
      records.delete(old.id)
    }
    this.persist(profileId, records)
    this.log(record.id, kind)
    for (const old of evicted) {
      this.log(old.id, 'deleted')
    }
    return { evicted }
  }

  async update(
    profileId: string,
    id: string,
    change: (record: ClaudeArtifactRecord) => ClaudeArtifactRecord,
    kind: ClaudeArtifactChange['kind']
  ): Promise<ClaudeArtifactRecord | null> {
    const records = await this.records(profileId)
    const current = records.get(id)
    if (!current) {
      return null
    }
    const next = change(current)
    if (next !== current && JSON.stringify(next) !== JSON.stringify(current)) {
      records.set(id, next)
      this.persist(profileId, records)
      this.log(id, kind)
    }
    return next
  }

  async remove(profileId: string, id: string): Promise<ClaudeArtifactRecord | null> {
    const records = await this.records(profileId)
    const current = records.get(id) ?? null
    if (current) {
      records.delete(id)
      this.persist(profileId, records)
      this.log(id, 'deleted')
    }
    return current
  }

  changes(afterSeq: number): ClaudeArtifactChangesPage {
    return { seq: this.seq, changes: this.changeLog.filter((change) => change.seq > afterSeq) }
  }

  private log(recordId: string, kind: ClaudeArtifactChange['kind']): void {
    this.seq += 1
    this.changeLog.push({ seq: this.seq, recordId, kind })
    if (this.changeLog.length > this.maxChanges) {
      this.changeLog = this.changeLog.slice(-this.maxChanges)
    }
  }

  private path(profileId: string): string {
    return join(getTopoProfileDirectory(profileId, this.userDataPath), 'claude-artifacts.json')
  }

  private records(profileId: string): Promise<Map<string, ClaudeArtifactRecord>> {
    let loaded = this.cache.get(profileId)
    if (!loaded) {
      loaded = this.load(profileId)
      this.cache.set(profileId, loaded)
    }
    return loaded
  }

  private async load(profileId: string): Promise<Map<string, ClaudeArtifactRecord>> {
    const loaded = new Map<string, ClaudeArtifactRecord>()
    try {
      const parsed = jsonFields(JSON.parse(await readFile(this.path(profileId), 'utf8')))
      const stored = parsed?.version === 1 ? jsonFields(parsed.records) : null
      for (const value of Object.values(stored ?? {})) {
        if (isStoredRecord(value)) {
          loaded.set(value.id, value)
        }
      }
    } catch (error) {
      // An unreadable catalog must not stop capture; the next save rewrites it.
      if (errnoCodeOrUnknown(error) !== 'ENOENT') {
        console.warn('[claude-artifacts] index unreadable, starting empty', error)
      }
    }
    return loaded
  }

  private persist(profileId: string, records: Map<string, ClaudeArtifactRecord>): void {
    const file: ClaudeArtifactIndexFile = { version: 1, records: Object.fromEntries(records) }
    writeDurableSecureJsonFile(this.path(profileId), file)
  }
}
