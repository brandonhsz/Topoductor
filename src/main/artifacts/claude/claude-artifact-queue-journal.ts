import { readdir, readFile, rm } from 'node:fs/promises'
import { isAbsolute, join, relative } from 'node:path'
import { errnoCodeOrUnknown } from '../../../shared/errors/errno-code'
import { writeDurableSecureJsonFile } from '../../../shared/secure-storage/secure-file'
import { jsonFields } from './claude-artifact-json-fields'

// The upload queue's jobs on disk (`queue.json`) and the staging folders they own (`jobs/<id>/`).

export type ClaudeArtifactCapturedFile = { path: string; contentType: string; byteSize: number }

export type ClaudeArtifactStagedFile = ClaudeArtifactCapturedFile & { stagedPath: string }

export type ClaudeArtifactUploadJobInput = {
  id: string
  profileId: string
  artifactId: string
  versionId: string
  entryPath: string
  files: ClaudeArtifactStagedFile[]
  /** The previous version whose stored files the Worker copies for paths this one lacks. */
  inheritFrom: { versionId: string; files: ClaudeArtifactCapturedFile[] } | null
}

type JobSchedule = { attempts: number; nextAttemptAt: number; createdAt: number }

export type ClaudeArtifactUploadJob = ClaudeArtifactUploadJobInput &
  JobSchedule & { kind: 'upload'; uploaded: string[] }

export type ClaudeArtifactDeleteJob = JobSchedule & {
  kind: 'delete'
  id: string
  artifactId: string
  versionId: string | null
}

export type ClaudeArtifactQueueJob = ClaudeArtifactUploadJob | ClaudeArtifactDeleteJob

const JOB_ID = /^[A-Za-z0-9-]{1,64}$/u

function journalPath(directory: string): string {
  return join(directory, 'queue.json')
}

function jobsDirectory(directory: string): string {
  return join(directory, 'jobs')
}

export function claudeArtifactStagingDirectory(directory: string, jobId: string): string {
  if (!JOB_ID.test(jobId)) {
    throw new Error('Invalid Claude artifact job id')
  }
  return join(jobsDirectory(directory), jobId)
}

function isInside(root: string, path: string): boolean {
  const rel = relative(root, path)
  return rel.length > 0 && !rel.startsWith('..') && !isAbsolute(rel)
}

function isValidJob(directory: string, value: unknown): value is ClaudeArtifactQueueJob {
  const job = jsonFields(value)
  if (
    !job ||
    typeof job.id !== 'string' ||
    !JOB_ID.test(job.id) ||
    typeof job.artifactId !== 'string' ||
    typeof job.attempts !== 'number' ||
    typeof job.nextAttemptAt !== 'number' ||
    typeof job.createdAt !== 'number'
  ) {
    return false
  }
  if (job.kind === 'delete') {
    return job.versionId === null || typeof job.versionId === 'string'
  }
  if (job.kind !== 'upload' || !Array.isArray(job.files) || !Array.isArray(job.uploaded)) {
    return false
  }
  // A tampered journal must not make Topo upload files outside the job's own staging folder.
  const root = claudeArtifactStagingDirectory(directory, job.id)
  return job.files.every((file: unknown) => {
    const stagedPath = jsonFields(file)?.stagedPath
    return typeof stagedPath === 'string' && isInside(root, stagedPath)
  })
}

function isMissingFile(error: unknown): boolean {
  return errnoCodeOrUnknown(error) === 'ENOENT'
}

export async function readClaudeArtifactQueueJournal(
  directory: string
): Promise<ClaudeArtifactQueueJob[]> {
  try {
    const parsed = jsonFields(JSON.parse(await readFile(journalPath(directory), 'utf8')))
    return parsed?.version === 1 && Array.isArray(parsed.jobs)
      ? parsed.jobs.filter((job: unknown): job is ClaudeArtifactQueueJob =>
          isValidJob(directory, job)
        )
      : []
  } catch (error) {
    if (!isMissingFile(error)) {
      console.warn('[claude-artifacts] upload queue unreadable, starting empty', error)
    }
    return []
  }
}

export function writeClaudeArtifactQueueJournal(
  directory: string,
  jobs: readonly ClaudeArtifactQueueJob[]
): void {
  writeDurableSecureJsonFile(journalPath(directory), { version: 1, jobs })
}

export function removeClaudeArtifactStaging(directory: string, jobId: string): Promise<void> {
  return rm(claudeArtifactStagingDirectory(directory, jobId), {
    recursive: true,
    force: true
  }).catch((error: unknown) => {
    console.warn('[claude-artifacts] staging cleanup failed', error)
  })
}

/** Deletes staging folders no queued job owns (left by a crash between staging and enqueue). */
export async function removeOrphanClaudeArtifactStaging(
  directory: string,
  ownedJobIds: ReadonlySet<string>
): Promise<void> {
  const root = jobsDirectory(directory)
  let entries: string[]
  try {
    entries = await readdir(root)
  } catch (error) {
    if (isMissingFile(error)) {
      return
    }
    throw error
  }
  await Promise.all(
    entries
      .filter((entry) => !ownedJobIds.has(entry))
      .map((entry) => rm(join(root, entry), { recursive: true, force: true }))
  )
}
