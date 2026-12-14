import { describe, expect, it } from 'vitest'
import { parseGitConfigRemotes, parseWranglerAccountIds } from './cloud-account-project-signals'

describe('parseGitConfigRemotes', () => {
  it('reads every remote url and ignores other sections', () => {
    const config = [
      '[core]',
      '\turl = not-a-remote',
      '[remote "origin"]',
      '\turl = git@github.com:avena-io/panel.git',
      '\tfetch = +refs/heads/*:refs/remotes/origin/*',
      '[remote "upstream"]',
      '\turl = https://github.com/stablyai/orca.git',
      '[branch "main"]',
      '\tremote = origin'
    ].join('\n')
    expect(parseGitConfigRemotes(config)).toEqual([
      'github.com/avena-io/panel',
      'github.com/stablyai/orca'
    ])
  })
})

describe('parseWranglerAccountIds', () => {
  it('reads account_id from toml, env sections included', () => {
    const toml =
      'name = "api"\naccount_id = "aaa"\n[env.prod]\naccount_id = \'bbb\'\n# account_id = "ccc"'
    expect(parseWranglerAccountIds(toml, 'wrangler.toml')).toEqual(['aaa', 'bbb'])
  })

  it('reads account_id from json', () => {
    expect(parseWranglerAccountIds('{ "account_id": "aaa" }', 'wrangler.jsonc')).toEqual(['aaa'])
  })
})
