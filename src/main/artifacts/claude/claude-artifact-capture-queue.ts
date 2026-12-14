import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import type { ClaudeArtifactSnapshot } from '../../../shared/artifacts/claude-artifacts'
import type {
  ClaudeArtifactStoreClient,
  ClaudeArtifactStoreFailure
} from './claude-artifact-store-client'
import {
  claudeArtifactStagingDirectory,
  readClaudeArtifactQueueJournal,
  removeClaudeArtifactStaging,
  removeOrphanClaudeArtifactStaging,
  writeClaudeArtifactQueueJournal,
  type ClaudeArtifactCapturedFile,
  type ClaudeArtifactDeleteJob,
  type ClaudeArtifactQueueJob,
  type ClaudeArtifactUploadJob,
  type ClaudeArtifactUploadJobInput
} from './claude-artifact-queue-journal'
import { withInheritedClaudeArtifactFiles } from './claude-artifact-inherited-files'

// Uploads of captured Claude artifact copies and deletes of old copies, kept on disk across restarts.

export type ClaudeArtifactCaptureStoreClient = Pick<
  ClaudeArtifactStoreClient,
  'putFile' | 'inherit' | 'deleteVersion' | 'deleteArtifact'
>

export type ClaudeArtifactUploadSubject = Pick<
  ClaudeArtifactUploadJobInput,
  'profileId' | 'artifactId' | 'versionId'
>

export type ClaudeArtifactCaptureQueueOptions = {
  directory: string
  client: ClaudeArtifactCaptureStoreClient
  onSnapshot: (job: ClaudeArtifactUploadSubject, snapshot: ClaudeArtifactSnapshot) => void
  now?: () => number
  setTimer?: (run: () => void, delayMs: number) => () => void
}

const MAX_FAILED_ATTEMPTS = 8
const BASE_BACKOFF_MS = 2_000
const MAX_BACKOFF_MS = 5 * 60_000
// Why: a token may never come back (signed out for good); staged bytes must not live forever.
const MAX_JOB_AGE_MS = 7 * 24 * 60 * 60_000

function defaultTimer(run: () => void, delayMs: number): () => void {
  const timer = setTimeout(run, delayMs)
  timer.unref?.()
  return () => clearTimeout(timer)
}

export class ClaudeArtifactCaptureQueue {
  private readonly options: ClaudeArtifactCaptureQueueOptions
  private readonly now: () => number
  private jobs: ClaudeArtifactQueueJob[] = []
  private running: Promise<void> | null = null
  private cancelTimer: (() => void) | null = null
  private stopped = false
  private loaded = false
  // Why: a capture may stage before the journal loads; the orphan sweep must not take its folder.
  private readonly idsIssuedWhileLoading = new Set<string>()
  private readonly cleanups = new Set<Promise<void>>()

  constructor(options: ClaudeArtifactCaptureQueueOptions) {
    this.options = options
    this.now = options.now ?? Date.now
  }

  async start(): Promise<void> {
    const stored = await readClaudeArtifactQueueJournal(this.options.directory)
    this.jobs = [...stored, ...this.jobs]
    this.loaded = true
    if (this.jobs.length > stored.length) {
      this.persist()
    }
    const owned = new Set([...this.jobs.map((job) => job.id), ...this.idsIssuedWhileLoading])
    this.idsIssuedWhileLoading.clear()
    this.schedule()
    await removeOrphanClaudeArtifactStaging(this.options.directory, owned)
  }

  stop(): void {
    this.stopped = true
    this.cancelTimer?.()
    this.cancelTimer = null
  }

  newJobId(): string {
    const id = randomUUID()
    if (!this.loaded) {
      this.idsIssuedWhileLoading.add(id)
    }
    return id
  }

  stagingDirectory(jobId: string): string {
    return claudeArtifactStagingDirectory(this.options.directory, jobId)
  }

  pendingJobCount(): number {
    return this.jobs.length
  }

  enqueueUpload(input: ClaudeArtifactUploadJobInput): void {
    const createdAt = this.now()
    this.jobs.push({
      ...input,
      kind: 'upload',
      uploaded: [],
      attempts: 0,
      nextAttemptAt: createdAt,
      createdAt
    })
    this.persist()
    this.schedule()
  }

  enqueueDelete(artifactId: string, versionId: string | null): void {
    const createdAt = this.now()
    this.jobs.push({
      kind: 'delete',
      id: this.newJobId(),
      artifactId,
      versionId,
      attempts: 0,
      nextAttemptAt: createdAt,
      createdAt
    })
    this.persist()
    this.schedule()
  }

  /** Drops uploads still waiting for an artifact that was deleted. */
  cancelArtifact(artifactId: string): void {
    const cancelled = this.jobs.filter(
      (job) => job.kind === 'upload' && job.artifactId === artifactId
    )
    if (cancelled.length === 0) {
      return
    }
    this.jobs = this.jobs.filter((job) => !cancelled.includes(job))
    for (const job of cancelled) {
      this.removeStaging(job.id)
    }
    this.persist()
  }

  /** Runs every job whose time has come, one at a time. */
  runDue(): Promise<void> {
    this.running ??= this.drain()
      // A run ends once the staging folders it released are gone.
      .then(async () => {
        await Promise.all(this.cleanups)
      })
      .finally(() => {
        this.running = null
        this.schedule()
      })
    return this.running
  }

  private async drain(): Promise<void> {
    for (;;) {
      const due = this.jobs.find((job) => job.nextAttemptAt <= this.now())
      if (!due || this.stopped) {
        return
      }
      try {
        await (due.kind === 'upload' ? this.runUpload(due) : this.runDelete(due))
      } catch (error) {
        console.warn('[claude-artifacts] queue job failed', error)
        if (!this.retry(due, { ok: false, reason: 'failed', retryable: true })) {
          if (due.kind === 'upload') {
            this.finishUpload(due, { status: 'missing', reason: 'upload-failed' })
          } else {
            this.drop(due)
          }
        }
      }
    }
  }

  private async runUpload(job: ClaudeArtifactUploadJob): Promise<void> {
    for (const file of job.files) {
      if (job.uploaded.includes(file.path)) {
        continue
      }
      let bytes: Uint8Array<ArrayBuffer>
      try {
        bytes = await readFile(file.stagedPath)
      } catch {
        this.finishUpload(job, { status: 'missing', reason: 'source-gone' })
        return
      }
      const put = await this.options.client.putFile(
        job.artifactId,
        job.versionId,
        file.path,
        bytes,
        file.contentType
      )
      if (!put.ok) {
        this.uploadFailed(job, put)
        return
      }
      job.uploaded.push(file.path)
      this.persist()
    }
    let files: ClaudeArtifactCapturedFile[] = job.files.map(({ path, contentType, byteSize }) => ({
      path,
      contentType,
      byteSize
    }))
    if (job.inheritFrom) {
      const inherited = await this.options.client.inherit(
        job.artifactId,
        job.versionId,
        job.inheritFrom.versionId
      )
      if (!inherited.ok && inherited.reason !== 'not-found') {
        this.uploadFailed(job, inherited)
        return
      }
      files = withInheritedClaudeArtifactFiles(
        files,
        inherited.ok ? inherited.value : [],
        job.inheritFrom.files
      )
    }
    this.finishUpload(
      job,
      files.some((file) => file.path === job.entryPath)
        ? { status: 'captured', entryPath: job.entryPath, files }
        : { status: 'missing', reason: 'source-gone' }
    )
  }

  private uploadFailed(job: ClaudeArtifactUploadJob, failure: ClaudeArtifactStoreFailure): void {
    if (failure.reason === 'too-large') {
      this.finishUpload(job, { status: 'missing', reason: 'too-large' })
      return
    }
    if (failure.reason === 'store-unavailable') {
      if (!failure.retryable || this.now() - job.createdAt > MAX_JOB_AGE_MS) {
        this.finishUpload(job, { status: 'missing', reason: 'store-unavailable' })
        return
      }
      this.options.onSnapshot(job, { status: 'missing', reason: 'store-unavailable' })
      this.backoff(job)
      return
    }
    if (!this.retry(job, failure)) {
      this.finishUpload(job, { status: 'missing', reason: 'upload-failed' })
    }
  }

  private async runDelete(job: ClaudeArtifactDeleteJob): Promise<void> {
    const result =
      job.versionId === null
        ? await this.options.client.deleteArtifact(job.artifactId)
        : await this.options.client.deleteVersion(job.artifactId, job.versionId)
    if (result.ok || result.reason === 'not-found' || !this.retry(job, result)) {
      this.drop(job)
    }
  }

  /** Reschedules a retryable failure within its attempt budget; false means give up. */
  private retry(job: ClaudeArtifactQueueJob, failure: ClaudeArtifactStoreFailure): boolean {
    if (!failure.retryable || job.attempts + 1 >= MAX_FAILED_ATTEMPTS) {
      return false
    }
    this.backoff(job)
    return true
  }

  private backoff(job: ClaudeArtifactQueueJob): void {
    job.attempts += 1
    const delay = Math.min(BASE_BACKOFF_MS * 2 ** Math.min(job.attempts, 20), MAX_BACKOFF_MS)
    job.nextAttemptAt = this.now() + delay
    this.persist()
  }

  private finishUpload(job: ClaudeArtifactUploadJob, snapshot: ClaudeArtifactSnapshot): void {
    this.drop(job)
    this.removeStaging(job.id)
    this.options.onSnapshot(job, snapshot)
  }

  private drop(job: ClaudeArtifactQueueJob): void {
    this.jobs = this.jobs.filter((candidate) => candidate !== job)
    this.persist()
  }

  private schedule(): void {
    this.cancelTimer?.()
    this.cancelTimer = null
    if (this.stopped || this.running || this.jobs.length === 0) {
      return
    }
    const next = Math.min(...this.jobs.map((job) => job.nextAttemptAt))
    const setTimer = this.options.setTimer ?? defaultTimer
    this.cancelTimer = setTimer(() => void this.runDue(), Math.max(0, next - this.now()))
  }

  private removeStaging(jobId: string): void {
    const cleanup: Promise<void> = removeClaudeArtifactStaging(
      this.options.directory,
      jobId
    ).finally(() => this.cleanups.delete(cleanup))
    this.cleanups.add(cleanup)
  }

  private persist(): void {
    // Before start() loads the journal, writing would drop its jobs; start() persists the merge.
    if (this.loaded) {
      writeClaudeArtifactQueueJournal(this.options.directory, this.jobs)
    }
  }
}
