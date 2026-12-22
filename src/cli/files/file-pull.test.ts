import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { HandlerContext } from '../dispatch/dispatch'
import { FILE_PULL_HANDLERS } from './file-pull'

let cwd: string

beforeEach(async () => {
  cwd = await mkdtemp(join(tmpdir(), 'topo-file-pull-test-'))
  vi.spyOn(console, 'log').mockImplementation(() => {})
})

afterEach(async () => {
  vi.restoreAllMocks()
  await rm(cwd, { recursive: true, force: true })
})

function pull(source: Buffer, flags: Record<string, string | true> = {}, mtime = () => 1) {
  const call = vi.fn(async (_method: string, params: { offset: number; length: number }) => {
    const page = source.subarray(params.offset, params.offset + params.length)
    return {
      result: {
        contentBase64: page.toString('base64'),
        bytesRead: page.length,
        eof: params.offset + page.length >= source.length,
        size: source.length,
        mtime: mtime()
      }
    }
  })
  const context = {
    flags: new Map(Object.entries({ path: 'build/App.ipa', worktree: 'id:repo::wt', ...flags })),
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the handler reads only these members.
    client: { call, isRemote: true } as unknown as HandlerContext['client'],
    cwd,
    json: true
  }
  return FILE_PULL_HANDLERS['file pull'](context)
}

describe('file pull', () => {
  it('copies a file larger than one page byte for byte', async () => {
    const source = Buffer.alloc(900 * 1024, 'topo')
    await pull(source)
    expect((await readFile(join(cwd, 'App.ipa'))).equals(source)).toBe(true)
    expect(await readdir(cwd)).toEqual(['App.ipa'])
  })

  it('keeps an existing file unless --force', async () => {
    await writeFile(join(cwd, 'App.ipa'), 'old')
    await expect(pull(Buffer.from('new'))).rejects.toMatchObject({ code: 'file_exists' })
    expect(await readFile(join(cwd, 'App.ipa'), 'utf8')).toBe('old')
    await pull(Buffer.from('new'), { force: true })
    expect(await readFile(join(cwd, 'App.ipa'), 'utf8')).toBe('new')
  })

  it('leaves nothing behind when the file changes during the copy', async () => {
    let stamp = 0
    const source = Buffer.alloc(900 * 1024)
    await expect(pull(source, {}, () => (stamp += 1))).rejects.toMatchObject({
      code: 'file_changed'
    })
    expect(await readdir(cwd)).toEqual([])
  })
})
