// The checkout as one commit, uncommitted and untracked files included, without touching the user's
// index, branch or files.
import { randomUUID } from 'node:crypto'
import { copyFile, mkdtemp, rm, stat, utimes } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { runProcess } from '@topo/process-host'
import {
  CODE_HANDOFF_MAX_BUNDLE_BYTES,
  CODE_HANDOFF_MAX_KNOWN_CANDIDATES
} from '../../shared/code-handoff/code-handoff-contract'

const GIT_TIMEOUT_MS = 10 * 60_000

/** A snapshot refused for a reason the user can act on; `code` is stable. */
export class CodeSnapshotError extends Error {
  constructor(
    readonly code: string,
    message: string
  ) {
    super(message)
  }
}

const SNAPSHOT_IDENTITY = {
  GIT_AUTHOR_NAME: 'Topo',
  GIT_AUTHOR_EMAIL: 'topo@localhost',
  GIT_COMMITTER_NAME: 'Topo',
  GIT_COMMITTER_EMAIL: 'topo@localhost'
}

export type WorktreeSnapshot = {
  root: string
  branch: string
  commit: string
  /** Uncommitted paths the snapshot carries; empty when it is HEAD itself. */
  uncommitted: string[]
}

async function git(
  cwd: string,
  args: readonly string[],
  options: { env?: NodeJS.ProcessEnv; allowFailure?: boolean } = {}
): Promise<string> {
  const result = await runProcess({
    program: 'git',
    args,
    cwd,
    timeoutMs: GIT_TIMEOUT_MS,
    maxOutputBytes: 64 * 1024 * 1024,
    env: { ...process.env, ...options.env }
  })
  if (result.code !== 0 && !options.allowFailure) {
    throw new CodeSnapshotError(
      'git_failed',
      `git ${args[0]} failed: ${result.stderr.trim() || (result.timedOut ? 'timed out' : `exit ${result.code}`)}`
    )
  }
  return result.code === 0 ? result.stdout : ''
}

export async function snapshotWorktree(cwd: string): Promise<WorktreeSnapshot> {
  const root = (await git(cwd, ['rev-parse', '--show-toplevel'])).trim()
  const head = (
    await git(root, ['rev-parse', '--verify', '--quiet', 'HEAD'], { allowFailure: true })
  ).trim()
  if (!head) {
    throw new CodeSnapshotError('no_commits', 'This project has no commits yet; commit once first.')
  }
  if (await git(root, ['ls-files', '--unmerged'])) {
    throw new CodeSnapshotError(
      'unresolved_conflicts',
      'This workspace has unresolved merge conflicts; resolve them before sending its code.'
    )
  }
  const branch =
    (
      await git(root, ['symbolic-ref', '--quiet', '--short', 'HEAD'], { allowFailure: true })
    ).trim() || head.slice(0, 12)

  const scratch = await mkdtemp(join(tmpdir(), 'topo-code-snapshot-'))
  try {
    const env = { ...SNAPSHOT_IDENTITY, GIT_INDEX_FILE: join(scratch, 'index') }
    const userIndex = resolve(root, (await git(root, ['rev-parse', '--git-path', 'index'])).trim())
    // The copied index keeps Git's file stamps, so only changed files are hashed. It keeps the
    // index's own time too: Git rehashes files edited in the same tick as the index was written.
    await copyIndex(userIndex, env.GIT_INDEX_FILE).catch(() =>
      git(root, ['read-tree', 'HEAD'], { env })
    )
    await git(root, ['add', '--all'], { env })
    const tree = (await git(root, ['write-tree'], { env })).trim()
    const changed = await git(root, ['diff-tree', '-r', '--name-only', '-z', head, tree])
    const uncommitted = changed.split('\0').filter(Boolean)
    if (uncommitted.length === 0) {
      return { root, branch, commit: head, uncommitted }
    }
    const message = `Topo snapshot of ${branch} with uncommitted changes`
    const commit = (
      await git(root, ['commit-tree', tree, '-p', head, '-m', message], { env })
    ).trim()
    return { root, branch, commit, uncommitted }
  } finally {
    await rm(scratch, { recursive: true, force: true })
  }
}

/** The snapshot and its history, newest first, for the other host to pick what it already has. */
export async function listSnapshotHistory(snapshot: WorktreeSnapshot): Promise<string[]> {
  const output = await git(snapshot.root, [
    'rev-list',
    '--first-parent',
    `--max-count=${CODE_HANDOFF_MAX_KNOWN_CANDIDATES}`,
    snapshot.commit
  ])
  return output.split(/\r?\n/).filter(Boolean)
}

/** Writes what the other host lacks to a bundle file, and removes it once `send` is done. */
export async function withSnapshotBundle<T>(
  snapshot: WorktreeSnapshot,
  known: string | null,
  send: (bundle: { path: string; size: number }) => Promise<T>
): Promise<T> {
  const scratch = await mkdtemp(join(tmpdir(), 'topo-code-bundle-'))
  const path = join(scratch, 'code.bundle')
  // A bundle needs a ref to carry; a unique one keeps two sends of one project apart.
  const ref = `refs/topo/outgoing/${randomUUID()}`
  try {
    await git(snapshot.root, ['update-ref', ref, snapshot.commit])
    await git(snapshot.root, ['bundle', 'create', path, ref, ...(known ? [`^${known}`] : [])])
    const { size } = await stat(path)
    if (size > CODE_HANDOFF_MAX_BUNDLE_BYTES) {
      throw new CodeSnapshotError(
        'code_too_large',
        'The code to send is over 512 MB. Fetch the project on the other host first, or push the branch and start the worker from it.'
      )
    }
    return await send({ path, size })
  } finally {
    await git(snapshot.root, ['update-ref', '-d', ref], { allowFailure: true })
    await rm(scratch, { recursive: true, force: true })
  }
}

async function copyIndex(from: string, to: string): Promise<void> {
  const { atime, mtime } = await stat(from)
  await copyFile(from, to)
  await utimes(to, atime, mtime)
}
