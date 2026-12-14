import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ClaudeArtifactSnapshot } from '../../../shared/artifacts/claude-artifacts'
import {
  ClaudeArtifactCaptureQueue,
  type ClaudeArtifactCaptureStoreClient
} from './claude-artifact-capture-queue'
import type { ClaudeArtifactUploadJobInput } from './claude-artifact-queue-journal'
import type { ClaudeArtifactStoreResult } from './claude-artifact-store-client'

let directory: string
let now: number

const ok = <T>(value: T): ClaudeArtifactStoreResult<T> => ({ ok: true, value })

function fakeClient(
  overrides: Partial<ClaudeArtifactCaptureStoreClient> = {}
): ClaudeArtifactCaptureStoreClient {
  return {
    putFile: vi.fn(async () => ok(undefined)),
    inherit: vi.fn(async () => ok([])),
    deleteVersion: vi.fn(async () => ok(undefined)),
    deleteArtifact: vi.fn(async () => ok(undefined)),
    ...overrides
  }
}

async function queue(
  client: ClaudeArtifactCaptureStoreClient,
  onSnapshot = vi.fn<
    (job: { artifactId: string; versionId: string }, s: ClaudeArtifactSnapshot) => void
  >()
): Promise<{ queue: ClaudeArtifactCaptureQueue; onSnapshot: typeof onSnapshot }> {
  const instance = new ClaudeArtifactCaptureQueue({
    directory,
    client,
    onSnapshot,
    now: () => now,
    setTimer: () => () => {}
  })
  await instance.start()
  return { queue: instance, onSnapshot }
}

function stage(
  target: ClaudeArtifactCaptureQueue,
  files: Record<string, string>,
  overrides: Partial<ClaudeArtifactUploadJobInput> = {}
): ClaudeArtifactUploadJobInput {
  const jobId = target.newJobId()
  const root = target.stagingDirectory(jobId)
  const staged = Object.entries(files).map(([path, text]) => {
    const stagedPath = join(root, `${Math.random()}`)
    mkdirSync(root, { recursive: true })
    writeFileSync(stagedPath, text)
    return { path, contentType: 'text/html; charset=utf-8', byteSize: text.length, stagedPath }
  })
  return {
    id: jobId,
    profileId: 'profile-1',
    artifactId: 'artifact-0001',
    versionId: 'v2',
    entryPath: 'index.html',
    files: staged,
    inheritFrom: null,
    ...overrides
  }
}

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), 'claude-artifact-queue-'))
  now = 1_000
})

afterEach(() => {
  rmSync(directory, { recursive: true, force: true })
})

describe('ClaudeArtifactCaptureQueue', () => {
  it('uploads staged files, reports captured and deletes the staging', async () => {
    const client = fakeClient()
    const { queue: target, onSnapshot } = await queue(client)
    const job = stage(target, { 'index.html': '<html>', 'app.css': 'a{}' })
    target.enqueueUpload(job)

    await target.runDue()

    expect(client.putFile).toHaveBeenCalledTimes(2)
    expect(onSnapshot).toHaveBeenLastCalledWith(
      expect.objectContaining({ artifactId: 'artifact-0001', versionId: 'v2' }),
      {
        status: 'captured',
        entryPath: 'index.html',
        files: [
          { path: 'index.html', contentType: 'text/html; charset=utf-8', byteSize: 6 },
          { path: 'app.css', contentType: 'text/html; charset=utf-8', byteSize: 3 }
        ]
      }
    )
    expect(existsSync(target.stagingDirectory(job.id))).toBe(false)
    expect(target.pendingJobCount()).toBe(0)
  })

  it('inherits missing files from the previous version and lists them', async () => {
    const client = fakeClient({ inherit: vi.fn(async () => ok(['index.html'])) })
    const { queue: target, onSnapshot } = await queue(client)
    target.enqueueUpload(
      stage(
        target,
        { 'app.css': 'b{}' },
        {
          inheritFrom: {
            versionId: 'v1',
            files: [{ path: 'index.html', contentType: 'text/html; charset=utf-8', byteSize: 9 }]
          }
        }
      )
    )

    await target.runDue()

    expect(client.inherit).toHaveBeenCalledWith('artifact-0001', 'v2', 'v1')
    expect(onSnapshot).toHaveBeenLastCalledWith(expect.anything(), {
      status: 'captured',
      entryPath: 'index.html',
      files: [
        { path: 'app.css', contentType: 'text/html; charset=utf-8', byteSize: 3 },
        { path: 'index.html', contentType: 'text/html; charset=utf-8', byteSize: 9 }
      ]
    })
  })

  it('retries with backoff, survives a restart and gives up as upload-failed', async () => {
    const failing = fakeClient({
      putFile: vi.fn(async () => ({
        ok: false as const,
        reason: 'failed' as const,
        retryable: true
      }))
    })
    const first = await queue(failing)
    first.queue.enqueueUpload(stage(first.queue, { 'index.html': '<html>' }))
    await first.queue.runDue()
    expect(failing.putFile).toHaveBeenCalledTimes(1)
    await first.queue.runDue()
    expect(failing.putFile).toHaveBeenCalledTimes(1)

    const restarted = await queue(failing)
    expect(restarted.queue.pendingJobCount()).toBe(1)
    for (let attempt = 0; attempt < 20; attempt += 1) {
      now += 60 * 60_000
      await restarted.queue.runDue()
    }
    expect(restarted.onSnapshot).toHaveBeenLastCalledWith(expect.anything(), {
      status: 'missing',
      reason: 'upload-failed'
    })
    expect(restarted.queue.pendingJobCount()).toBe(0)
    expect(readdirSync(join(directory, 'jobs'))).toEqual([])
  })

  it('reports store-unavailable while the token is missing and captures once it arrives', async () => {
    let token = false
    const client = fakeClient({
      putFile: vi.fn(async () =>
        token
          ? ok(undefined)
          : { ok: false as const, reason: 'store-unavailable' as const, retryable: true }
      )
    })
    const { queue: target, onSnapshot } = await queue(client)
    target.enqueueUpload(stage(target, { 'index.html': '<html>' }))

    await target.runDue()
    expect(onSnapshot).toHaveBeenLastCalledWith(expect.anything(), {
      status: 'missing',
      reason: 'store-unavailable'
    })
    token = true
    now += 60 * 60_000
    await target.runDue()
    expect(onSnapshot).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.objectContaining({ status: 'captured' })
    )
  })

  it('finishes at once as store-unavailable when no store is configured', async () => {
    const client = fakeClient({
      putFile: vi.fn(async () => ({
        ok: false as const,
        reason: 'store-unavailable' as const,
        retryable: false
      }))
    })
    const { queue: target, onSnapshot } = await queue(client)
    target.enqueueUpload(stage(target, { 'index.html': '<html>' }))
    await target.runDue()

    expect(onSnapshot).toHaveBeenLastCalledWith(expect.anything(), {
      status: 'missing',
      reason: 'store-unavailable'
    })
    expect(target.pendingJobCount()).toBe(0)
  })

  it('reports source-gone when the entry is neither uploaded nor inherited', async () => {
    const { queue: target, onSnapshot } = await queue(fakeClient())
    target.enqueueUpload(stage(target, { 'app.css': 'a{}' }))
    await target.runDue()

    expect(onSnapshot).toHaveBeenLastCalledWith(expect.anything(), {
      status: 'missing',
      reason: 'source-gone'
    })
  })

  it('runs version and artifact deletes, and cancels uploads of a deleted artifact', async () => {
    const client = fakeClient()
    const { queue: target, onSnapshot } = await queue(client)
    const job = stage(target, { 'index.html': '<html>' })
    target.enqueueUpload(job)
    target.cancelArtifact('artifact-0001')
    target.enqueueDelete('artifact-0001', 'v1')
    target.enqueueDelete('artifact-0001', null)

    await target.runDue()

    expect(client.putFile).not.toHaveBeenCalled()
    expect(onSnapshot).not.toHaveBeenCalled()
    expect(client.deleteVersion).toHaveBeenCalledWith('artifact-0001', 'v1')
    expect(client.deleteArtifact).toHaveBeenCalledWith('artifact-0001')
    expect(existsSync(target.stagingDirectory(job.id))).toBe(false)
  })

  it('removes staging folders no queued job owns when it starts', async () => {
    const orphan = join(directory, 'jobs', 'orphan-job')
    mkdirSync(orphan, { recursive: true })
    await queue(fakeClient())
    expect(existsSync(orphan)).toBe(false)
  })

  it('keeps jobs staged before the journal loads and their folders', async () => {
    const stored = await queue(fakeClient())
    stored.queue.enqueueDelete('artifact-0001', 'v1')
    const instance = new ClaudeArtifactCaptureQueue({
      directory,
      client: fakeClient(),
      onSnapshot: vi.fn(),
      now: () => now,
      setTimer: () => () => {}
    })
    const job = stage(instance, { 'index.html': '<html>' })
    instance.enqueueUpload(job)
    await instance.start()

    expect(instance.pendingJobCount()).toBe(2)
    expect(existsSync(instance.stagingDirectory(job.id))).toBe(true)
    expect((await queue(fakeClient())).queue.pendingJobCount()).toBe(2)
  })
})
