import { beforeEach, describe, expect, it, vi } from 'vitest'
import { currentUpdateNudge, nudgeForRelease, resetUpdateNudgeCache } from '../src/whats-new/update-nudge'

beforeEach(() => resetUpdateNudgeCache())

const ENV = {} as NodeJS.ProcessEnv

const feed = (version: string) =>
  vi.fn(async () => new Response(`version: ${version}\nfiles:\n  - url: Topo.zip\n`))

describe('update nudge', () => {
  it('nudges every install before the latest release', async () => {
    const fetchImpl = feed('1.4.318')
    const nudge = await currentUpdateNudge(0, fetchImpl as unknown as typeof fetch, ENV)
    expect(nudge).toMatchObject({ id: 'release-1.4.318', maxVersion: '1.4.317' })
    expect(nudge.rollout.version).toBe(1)
    expect(fetchImpl).toHaveBeenCalledWith(
      'https://github.com/brandonhsz/Topoductor/releases/latest/download/latest-mac.yml',
      expect.anything()
    )
  })

  it('reads GitHub once a minute and keeps the last version when GitHub fails', async () => {
    await currentUpdateNudge(0, feed('1.4.318') as unknown as typeof fetch, ENV)
    const failing = vi.fn(async () => new Response('', { status: 502 }))
    expect((await currentUpdateNudge(30_000, failing as unknown as typeof fetch, ENV)).id).toBe('release-1.4.318')
    expect(failing).not.toHaveBeenCalled()
    expect((await currentUpdateNudge(61_000, failing as unknown as typeof fetch, ENV)).id).toBe('release-1.4.318')
    expect(failing).toHaveBeenCalledTimes(1)
  })

  it('sends only the rollout block without a release to point at', () => {
    expect(nudgeForRelease(null)).not.toHaveProperty('id')
    expect(nudgeForRelease('2.0.0')).not.toHaveProperty('id')
  })
})
