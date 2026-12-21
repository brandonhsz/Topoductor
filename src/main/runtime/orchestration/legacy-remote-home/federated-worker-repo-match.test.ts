import { describe, expect, it } from 'vitest'
import type { Repo } from '../../../../shared/repository/repo-types'
import { selectMatchingServerRepo } from '../../../../shared/repository/server-repo-match'
import { resolveCallerRepoOnServer } from './federated-worker-repo-match'

function repo(id: string, fields: Partial<Repo> = {}): Repo {
  return {
    id,
    path: `/srv/${id}`,
    displayName: id,
    badgeColor: 'blue',
    addedAt: 1,
    kind: 'git',
    ...fields
  }
}

const remoteIdentity = (canonicalKey: string) => ({
  canonicalKey,
  remoteName: 'origin',
  remoteUrl: `git@${canonicalKey}.git`
})

describe('selectMatchingServerRepo', () => {
  const caller = repo('local', {
    path: '/Users/me/code/topo',
    displayName: 'Topo',
    gitRemoteIdentity: remoteIdentity('github.com/acme/topo')
  })

  it('prefers the same git remote over a same-named project', () => {
    const sameRemote = repo('remote-a', {
      displayName: 'renamed',
      gitRemoteIdentity: remoteIdentity('GitHub.com/acme/topo')
    })
    expect(selectMatchingServerRepo(caller, [repo('Topo'), sameRemote])).toEqual({
      repo: sameRemote
    })
  })

  it('falls back to the project name, then the folder name', () => {
    const named = repo('remote-b', { displayName: 'topo' })
    expect(selectMatchingServerRepo(caller, [repo('other'), named])).toEqual({ repo: named })
    const folder = repo('remote-c', { displayName: 'checkout', path: 'C:\\src\\topo\\' })
    expect(selectMatchingServerRepo(caller, [repo('other'), folder])).toEqual({ repo: folder })
  })

  it('refuses to guess between several matches or none', () => {
    const twins = [repo('a', { displayName: 'Topo' }), repo('b', { displayName: 'Topo' })]
    expect(selectMatchingServerRepo(caller, twins)).toEqual({ candidates: twins })
    expect(selectMatchingServerRepo(caller, [repo('other')])).toEqual({
      candidates: [repo('other')]
    })
  })
})

describe('resolveCallerRepoOnServer', () => {
  function callerIn(callerWorktreeId: string, callerRepo: Repo) {
    return { callerWorktreeId, readCallerRepo: async () => callerRepo }
  }

  it('names the matched server project by id', async () => {
    await expect(
      resolveCallerRepoOnServer({
        ...callerIn('local::wt', repo('local', { displayName: 'api' })),
        serverName: 'linux-box',
        listServerRepos: async () => ({ repos: [repo('srv-api', { displayName: 'api' })] })
      })
    ).resolves.toBe('id:srv-api')
  })

  it('lists the choices when nothing matches', async () => {
    await expect(
      resolveCallerRepoOnServer({
        ...callerIn('local::wt', repo('local', { displayName: 'api' })),
        serverName: 'linux-box',
        listServerRepos: async () => ({ repos: [repo('srv-web', { displayName: 'web' })] })
      })
    ).rejects.toMatchObject({
      code: 'invalid_argument',
      message: expect.stringContaining('--repo id:srv-web (web)')
    })
  })

  it('refuses a matched folder project and a multi-repo folder caller', async () => {
    await expect(
      resolveCallerRepoOnServer({
        ...callerIn('local::wt', repo('local', { displayName: 'notes' })),
        serverName: 'linux-box',
        listServerRepos: async () => ({
          repos: [repo('srv-notes', { displayName: 'notes', kind: 'folder' })]
        })
      })
    ).rejects.toMatchObject({ message: expect.stringContaining('is a folder project') })
    await expect(
      resolveCallerRepoOnServer({
        ...callerIn('folder:fw1', repo('local')),
        serverName: 'linux-box',
        listServerRepos: async () => ({ repos: [] })
      })
    ).rejects.toMatchObject({ message: expect.stringContaining('spans several projects') })
  })
})
