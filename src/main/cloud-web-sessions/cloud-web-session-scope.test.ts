import { describe, expect, it } from 'vitest'
import {
  cloudWebSessionMirrorOf,
  cloudWebSessionRepoIdsOf,
  withCloudWebSessionMirror
} from './cloud-web-session-scope'

describe('a web session’s scope from the host’s settings', () => {
  it('mirrors everything and lists every repo by default', () => {
    expect(cloudWebSessionMirrorOf({})).toEqual({ settings: true, layout: true })
    expect(cloudWebSessionRepoIdsOf({})).toBeUndefined()
  })

  it('prefers the host’s repos over the ones a cloud page names', () => {
    expect(cloudWebSessionRepoIdsOf({ cloudWebSessionRepoIds: ['a'] }, ['b'])).toEqual(['a'])
    expect(cloudWebSessionRepoIdsOf({ cloudWebSessionRepoIds: null }, ['b'])).toEqual(['b'])
    expect(cloudWebSessionRepoIdsOf({ cloudWebSessionRepoIds: [] })).toBeUndefined()
  })

  it('writes the mirror choice into the link, even when nothing is mirrored', () => {
    const link = 'https://x.trycloudflare.com/web-index.html#pairing=abc'
    expect(withCloudWebSessionMirror(link, { settings: true, layout: false })).toBe(
      `${link}&mirror=settings`
    )
    expect(
      new URLSearchParams(
        new URL(withCloudWebSessionMirror(link, { settings: false, layout: false })).hash.slice(1)
      ).get('mirror')
    ).toBe('')
  })
})
