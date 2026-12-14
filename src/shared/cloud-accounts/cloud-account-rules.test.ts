import { describe, expect, it } from 'vitest'
import type { CloudRule } from './cloud-account-types'
import { cloudRuleMatches, normalizeGitRemote, pickCloudRule } from './cloud-account-rules'

const HOME = '/Users/me'

function rule(kind: CloudRule['kind'], pattern: string, profileId = 'p'): CloudRule {
  return { id: `${kind}:${pattern}`, kind, pattern, profileId, createdAt: 0 }
}

const signals = (overrides: Partial<Parameters<typeof cloudRuleMatches>[1]> = {}) => ({
  path: '/Users/me/repos/avena/panel',
  remotes: ['github.com/avena-io/panel'],
  wranglerAccountIds: [],
  ...overrides
})

describe('normalizeGitRemote', () => {
  it.each([
    ['git@github.com:avena-io/panel.git', 'github.com/avena-io/panel'],
    ['https://user@github.com/Avena-IO/panel.git', 'github.com/avena-io/panel'],
    ['ssh://git@gitlab.example.com:2222/team/app.git', 'gitlab.example.com/team/app'],
    ['https://github.com/avena-io/panel/', 'github.com/avena-io/panel']
  ])('%s → %s', (url, expected) => {
    expect(normalizeGitRemote(url)).toBe(expected)
  })
})

describe('cloudRuleMatches', () => {
  it('expands ~ and lets a trailing /** match the folder and anything under it', () => {
    const avena = rule('folder', '~/repos/avena/**')
    expect(cloudRuleMatches(avena, signals(), HOME)).toBe(true)
    expect(cloudRuleMatches(avena, signals({ path: '/Users/me/repos/avena' }), HOME)).toBe(true)
    expect(cloudRuleMatches(avena, signals({ path: '/Users/me/repos/avenas' }), HOME)).toBe(false)
  })

  it('keeps * inside one folder', () => {
    const shallow = rule('folder', '~/repos/*')
    expect(cloudRuleMatches(shallow, signals({ path: '/Users/me/repos/topo' }), HOME)).toBe(true)
    expect(cloudRuleMatches(shallow, signals(), HOME)).toBe(false)
  })

  it('matches git remotes in any spelling', () => {
    expect(cloudRuleMatches(rule('git-remote', 'git@github.com:avena-io/*'), signals(), HOME)).toBe(
      true
    )
    expect(cloudRuleMatches(rule('git-remote', 'github.com/other/*'), signals(), HOME)).toBe(false)
  })

  it('matches a wrangler account id exactly', () => {
    const wrangler = rule('wrangler-account', '7c1e')
    expect(cloudRuleMatches(wrangler, signals({ wranglerAccountIds: ['7c1e'] }), HOME)).toBe(true)
    expect(cloudRuleMatches(wrangler, signals({ wranglerAccountIds: ['7c1e0'] }), HOME)).toBe(false)
  })
})

describe('pickCloudRule', () => {
  it('prefers the most specific match and an exact wrangler account above all', () => {
    const broad = rule('folder', '~/repos/**', 'personal')
    const narrow = rule('folder', '~/repos/avena/**', 'avena')
    expect(pickCloudRule([broad, narrow], signals(), HOME)?.profileId).toBe('avena')
    const wrangler = rule('wrangler-account', 'acct-personal', 'personal')
    expect(
      pickCloudRule([narrow, wrangler], signals({ wranglerAccountIds: ['acct-personal'] }), HOME)
        ?.profileId
    ).toBe('personal')
    expect(pickCloudRule([narrow], signals({ path: '/tmp/x', remotes: [] }), HOME)).toBeNull()
  })
})
