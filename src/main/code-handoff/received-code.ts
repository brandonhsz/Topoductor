// Code another of the user's machines sends as a git bundle, kept under refs/topo/received/ so a
// worktree can start from it. It never touches a branch or a checkout.
import { randomUUID } from 'node:crypto'
import { mkdtemp, open, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  CODE_HANDOFF_CHUNK_BYTES,
  CODE_HANDOFF_MAX_BUNDLE_BYTES,
  type CodeHandoffBegun,
  type CodeHandoffReceived
} from '../../shared/code-handoff/code-handoff-contract'
import { toLinuxPath } from '../../shared/file-access/wsl-paths'
import { gitExecFileAsync } from '../git/command-runner/git-exec-file'

const IDLE_UPLOAD_MS = 10 * 60_000
const MAX_UPLOADS = 8
const FETCH_TIMEOUT_MS = 10 * 60_000

export type ReceivingRepo = { path: string; wslDistro?: string }

type Upload = {
  repo: ReceivingRepo
  dir: string
  bundlePath: string
  size: number
  touchedAt: number
  busy: boolean
}

const uploads = new Map<string, Upload>()

const gitOptions = (repo: ReceivingRepo) => ({
  cwd: repo.path,
  ...(repo.wslDistro ? { wslDistro: repo.wslDistro } : {})
})

async function dropUpload(uploadId: string): Promise<void> {
  const upload = uploads.get(uploadId)
  uploads.delete(uploadId)
  if (upload) {
    await rm(upload.dir, { recursive: true, force: true })
  }
}

async function dropIdleUploads(now: number): Promise<void> {
  const idle = [...uploads].filter(
    ([, upload]) => !upload.busy && now - upload.touchedAt > IDLE_UPLOAD_MS
  )
  await Promise.all(idle.map(([uploadId]) => dropUpload(uploadId)))
}

async function newestKnownCommit(
  repo: ReceivingRepo,
  candidates: readonly string[]
): Promise<string | null> {
  const { stdout } = await gitExecFileAsync(['cat-file', '--batch-check=%(objecttype)'], {
    ...gitOptions(repo),
    stdin: `${candidates.join('\n')}\n`
  })
  const index = stdout.split(/\r?\n/).indexOf('commit')
  return candidates[index] ?? null
}

async function withUpload<T>(uploadId: string, run: (upload: Upload) => Promise<T>): Promise<T> {
  const upload = uploads.get(uploadId)
  if (!upload) {
    throw new Error('code_handoff_expired: this transfer is no longer open; send the code again.')
  }
  if (upload.busy) {
    throw new Error('code_handoff_busy: this transfer is still saving the previous request.')
  }
  upload.busy = true
  try {
    return await run(upload)
  } finally {
    upload.busy = false
    upload.touchedAt = Date.now()
  }
}

export async function beginReceivingCode(
  repo: ReceivingRepo,
  candidates: readonly string[]
): Promise<CodeHandoffBegun> {
  await dropIdleUploads(Date.now())
  if (uploads.size >= MAX_UPLOADS) {
    throw new Error('code_handoff_busy: too many transfers are open on this host; try again soon.')
  }
  const known = await newestKnownCommit(repo, candidates)
  const dir = await mkdtemp(join(tmpdir(), 'topo-code-handoff-'))
  const uploadId = randomUUID()
  uploads.set(uploadId, {
    repo,
    dir,
    bundlePath: join(dir, 'code.bundle'),
    size: 0,
    touchedAt: Date.now(),
    busy: false
  })
  return { uploadId, known }
}

export async function receiveCodeChunk(
  uploadId: string,
  offset: number,
  contentBase64: string
): Promise<{ size: number }> {
  return withUpload(uploadId, async (upload) => {
    const bytes = Buffer.from(contentBase64, 'base64')
    if (offset !== upload.size || bytes.length > CODE_HANDOFF_CHUNK_BYTES) {
      throw new Error(`code_handoff_out_of_order: expected offset ${upload.size}.`)
    }
    if (upload.size + bytes.length > CODE_HANDOFF_MAX_BUNDLE_BYTES) {
      throw new Error('code_handoff_too_large: the code to send is over 512 MB.')
    }
    const file = await open(upload.bundlePath, 'a', 0o600)
    try {
      await file.appendFile(bytes)
    } finally {
      await file.close()
    }
    upload.size += bytes.length
    return { size: upload.size }
  })
}

export function receivedRef(label: string): string {
  const name = label
    .replace(/[^A-Za-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 100)
  return `refs/topo/received/${name || 'code'}`
}

export async function commitReceivedCode(
  uploadId: string,
  commit: string,
  label: string
): Promise<CodeHandoffReceived> {
  const ref = receivedRef(label)
  try {
    return await withUpload(uploadId, async ({ repo, bundlePath, size }) => {
      const options = { ...gitOptions(repo), timeout: FETCH_TIMEOUT_MS }
      if (size > 0) {
        const source = repo.wslDistro ? toLinuxPath(bundlePath) : bundlePath
        await gitExecFileAsync(['bundle', 'unbundle', source], options)
      }
      // `^{commit}` refuses an id the bundle did not bring.
      await gitExecFileAsync(['rev-parse', '--verify', '--quiet', `${commit}^{commit}`], options)
      await gitExecFileAsync(['update-ref', ref, commit], options)
      return { commit, ref }
    })
  } finally {
    await dropUpload(uploadId)
  }
}
