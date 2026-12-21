import { execFileSync } from 'node:child_process'
import { mkdtemp, readFile, realpath, rm, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  beginReceivingCode,
  commitReceivedCode,
  receiveCodeChunk
} from '../../main/code-handoff/received-code'
import { CODE_HANDOFF_CHUNK_BYTES } from '../../shared/code-handoff/code-handoff-contract'
import {
  listSnapshotHistory,
  snapshotWorktree,
  withSnapshotBundle
} from '../../shared/code-handoff/worktree-snapshot'

let root: string
let sender: string
let receiver: string

const git = (cwd: string, ...args: string[]): string =>
  execFileSync('git', args, { cwd, encoding: 'utf8' }).trim()

beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'topo-code-handoff-test-')))
  sender = join(root, 'sender')
  receiver = join(root, 'receiver')
  git(root, 'init', '--quiet', '-b', 'main', sender)
  git(sender, 'config', 'user.name', 'Test')
  git(sender, 'config', 'user.email', 'test@example.com')
  git(sender, 'config', 'core.autocrlf', 'false')
  await writeFile(join(sender, 'app.txt'), 'one\n')
  await writeFile(join(sender, '.gitignore'), 'secret.env\n')
  git(sender, 'add', '-A')
  git(sender, 'commit', '--quiet', '-m', 'first')
  git(root, 'clone', '--quiet', sender, receiver)
})

afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

async function send(label = 'main') {
  const snapshot = await snapshotWorktree(sender)
  const { uploadId, known } = await beginReceivingCode(
    { path: receiver },
    await listSnapshotHistory(snapshot)
  )
  if (known !== snapshot.commit) {
    await withSnapshotBundle(snapshot, known, async ({ path }) => {
      const bytes = await readFile(path)
      for (let offset = 0; offset < bytes.length; offset += CODE_HANDOFF_CHUNK_BYTES) {
        const chunk = bytes.subarray(offset, offset + CODE_HANDOFF_CHUNK_BYTES)
        await receiveCodeChunk(uploadId, offset, chunk.toString('base64'))
      }
    })
  }
  return { snapshot, known, received: await commitReceivedCode(uploadId, snapshot.commit, label) }
}

describe('sending code to another host', () => {
  it('carries staged, unstaged, untracked and deleted files, but never ignored ones', async () => {
    await writeFile(join(sender, 'gone.txt'), 'x\n')
    git(sender, 'add', '-A')
    git(sender, 'commit', '--quiet', '-m', 'local only')
    await writeFile(join(sender, 'app.txt'), 'two\n')
    await writeFile(join(sender, 'staged.txt'), 'staged\n')
    git(sender, 'add', 'staged.txt')
    await writeFile(join(sender, 'new.txt'), 'new\n')
    await writeFile(join(sender, 'secret.env'), 'KEY=1\n')
    await rm(join(sender, 'gone.txt'))
    const before = git(sender, 'status', '--porcelain')

    const { snapshot, received } = await send()

    expect(snapshot.uncommitted.toSorted()).toEqual([
      'app.txt',
      'gone.txt',
      'new.txt',
      'staged.txt'
    ])
    expect(git(receiver, 'ls-tree', '--name-only', received.commit).split('\n')).toEqual([
      '.gitignore',
      'app.txt',
      'new.txt',
      'staged.txt'
    ])
    expect(git(receiver, 'show', `${received.ref}:app.txt`)).toBe('two')
    expect(git(sender, 'status', '--porcelain')).toBe(before)
    expect(git(sender, 'for-each-ref', 'refs/topo')).toBe('')
  })

  it('leaves the receiving checkout and its branches alone, and a worktree can start there', async () => {
    await writeFile(join(sender, 'app.txt'), 'two\n')
    const head = git(receiver, 'rev-parse', 'HEAD')
    const { received } = await send()
    expect(git(receiver, 'rev-parse', 'HEAD')).toBe(head)
    expect(git(receiver, 'status', '--porcelain')).toBe('')
    const build = join(root, 'build')
    git(receiver, 'worktree', 'add', '--quiet', '-b', 'build', build, received.commit)
    expect(await readFile(join(build, 'app.txt'), 'utf8')).toMatch(/^two\r?\n$/)
  })

  it('carries a same-size edit made in the same tick as the last index write', async () => {
    git(sender, 'config', 'core.trustctime', 'false')
    const file = join(sender, 'app.txt')
    const tick = new Date(1_700_000_000_000)
    await utimes(file, tick, tick)
    git(sender, 'update-index', '--refresh')
    await writeFile(file, 'two\n')
    await utimes(file, tick, tick)
    await utimes(join(sender, '.git', 'index'), tick, tick)
    const { received } = await send()
    expect(git(receiver, 'show', `${received.commit}:app.txt`)).toBe('two')
  })

  it('sends nothing when the host already has the commit', async () => {
    const { snapshot, known, received } = await send()
    expect(known).toBe(snapshot.commit)
    expect(received.commit).toBe(git(sender, 'rev-parse', 'HEAD'))
  })

  it('sends the whole history to a project that shares none of it', async () => {
    await rm(receiver, { recursive: true, force: true })
    git(root, 'init', '--quiet', receiver)
    const { known, received } = await send()
    expect(known).toBeNull()
    expect(git(receiver, 'show', `${received.commit}:app.txt`)).toBe('one')
  })

  it('replaces the last copy of a branch and keeps any label inside refs/topo/received', async () => {
    const first = await send('feat/../login fix')
    await writeFile(join(sender, 'app.txt'), 'three\n')
    const second = await send('feat/../login fix')
    expect(second.received.ref).toBe(first.received.ref)
    expect(git(receiver, 'for-each-ref', '--format=%(refname) %(objectname)', 'refs/topo')).toBe(
      `refs/topo/received/feat-login-fix ${second.snapshot.commit}`
    )
  })

  it('refuses a chunk out of order, and a commit the bundle did not bring', async () => {
    const candidates = [git(sender, 'rev-parse', 'HEAD')]
    const { uploadId } = await beginReceivingCode({ path: receiver }, candidates)
    await expect(receiveCodeChunk(uploadId, 5, 'AAAA')).rejects.toThrow('code_handoff_out_of_order')
    await expect(commitReceivedCode(uploadId, 'a'.repeat(40), 'main')).rejects.toThrow()
    await expect(receiveCodeChunk(uploadId, 0, 'AAAA')).rejects.toThrow('code_handoff_expired')
    expect(git(receiver, 'for-each-ref', 'refs/topo')).toBe('')
  })

  it('refuses unresolved conflicts', async () => {
    git(sender, 'checkout', '--quiet', '-b', 'other')
    await writeFile(join(sender, 'app.txt'), 'other\n')
    git(sender, 'commit', '--quiet', '-am', 'other')
    git(sender, 'checkout', '--quiet', 'main')
    await writeFile(join(sender, 'app.txt'), 'main\n')
    git(sender, 'commit', '--quiet', '-am', 'main')
    expect(() => git(sender, 'merge', 'other')).toThrow()
    await expect(snapshotWorktree(sender)).rejects.toThrow('unresolved merge conflicts')
  })
})
