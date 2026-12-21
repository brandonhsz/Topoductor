import { describe, expect, it } from 'vitest'
import { isWebPushOpenPath, parseWebPushOpenLink } from './web-push-open-link'

describe('parseWebPushOpenLink', () => {
  it('reads the push fields from topo://push-open', () => {
    expect(
      parseWebPushOpenLink(
        'topo://push-open?host=RE94abc&worktree=wt-1&pane=tab%3A1&exec=runtime%3Ax&id=n-7'
      )
    ).toEqual({
      topo: {
        hostFingerprint: 'RE94abc',
        worktreeId: 'wt-1',
        paneKey: 'tab:1',
        executionHost: 'runtime:x',
        notificationId: 'n-7'
      }
    })
    expect(parseWebPushOpenLink('topo:///push-open?host=RE94abc')).toEqual({
      topo: { hostFingerprint: 'RE94abc' }
    })
  })

  it('ignores other links and links without a host', () => {
    expect(parseWebPushOpenLink('topo://push-open?worktree=wt-1')).toBeNull()
    expect(parseWebPushOpenLink('topo://bot/abc')).toBeNull()
    expect(parseWebPushOpenLink('https://push-open/?host=x')).toBeNull()
    expect(parseWebPushOpenLink('not a url')).toBeNull()
  })

  it('matches the router path so Expo Router does not show an unmatched route', () => {
    expect(isWebPushOpenPath('push-open?host=x')).toBe(true)
    expect(isWebPushOpenPath('/push-open')).toBe(true)
    expect(isWebPushOpenPath('/push-opener')).toBe(false)
  })
})
