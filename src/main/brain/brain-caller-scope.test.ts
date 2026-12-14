import { describe, expect, it } from 'vitest'
import { brainCallerScopes } from './brain-caller-scope'

const remote = {
  gitRemoteIdentity: {
    canonicalKey: 'github.com/avena/panel',
    remoteName: 'origin',
    remoteUrl: 'git@github.com:avena/panel.git'
  }
}

describe('brainCallerScopes', () => {
  it('sees only the global memory outside a workspace', () => {
    expect(brainCallerScopes(null, () => undefined)).toEqual({
      scopes: ['global'],
      writeScope: 'global'
    })
  })

  it('names a repo by its remote, so every host shares it', () => {
    expect(brainCallerScopes('repo-1::/Users/me/panel', () => remote)).toEqual({
      scopes: ['global', 'repo:github.com/avena/panel'],
      writeScope: 'repo:github.com/avena/panel'
    })
  })

  it('keeps a repo without a network remote to this host', () => {
    expect(brainCallerScopes('repo-1::/Users/me/scratch', () => ({})).writeScope).toBe(
      'workspace:repo-1'
    )
  })

  it('keeps a folder workspace to this host', () => {
    expect(brainCallerScopes('folder:abc', () => remote).writeScope).toBe('workspace:folder:abc')
  })
})
