import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DictationHistory } from './dictation-history'

vi.mock('../../persistence/loading-store/user-data-path', () => ({
  getCanonicalUserDataPath: () => tmpdir()
}))

let folder: string
let path: string
beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), 'dictation-history-'))
  path = join(folder, 'history.json')
})
afterEach(() => rm(folder, { recursive: true, force: true }))

const texts = async (history: DictationHistory): Promise<string[]> =>
  (await history.list()).map((entry) => entry.text)

describe('DictationHistory', () => {
  it('keeps the newest first across restarts, even when written at once', async () => {
    const history = new DictationHistory(path)
    await Promise.all([history.add('uno', 'notepad'), history.add('dos', 'WhatsApp')])
    expect(await texts(new DictationHistory(path))).toEqual(['dos', 'uno'])
  })

  it('forgets one entry or all of them', async () => {
    const history = new DictationHistory(path)
    await history.add('uno', '')
    await history.add('dos', '')
    const [newest] = await history.list()
    await history.forget(newest.id)
    expect(await texts(history)).toEqual(['uno'])
    await history.forget(null)
    expect(await texts(history)).toEqual([])
  })

  it('starts over from a damaged file', async () => {
    await writeFile(path, '{not json')
    const history = new DictationHistory(path)
    expect(await texts(history)).toEqual([])
    await history.add('uno', '')
    expect(await texts(history)).toEqual(['uno'])
  })
})
