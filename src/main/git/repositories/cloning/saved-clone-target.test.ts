import { afterEach, describe, expect, it, vi } from 'vitest'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../shared/execution-host/execution-host'
import type { Repo } from '../../../../shared/repository/repo-types'
import { checkCloneTarget } from './clone-target-check'
import { getSavedProjectPathKeys } from './repo-clone-path'
import { reuseSavedCloneTarget } from './saved-clone-target'

const url = 'https://github.com/brandonhsz/Topoductor.git'
const roots: string[] = []

function git(cwd: string, ...args: string[]): void {
  execFileSync('git', ['-C', cwd, '-c', 'user.name=t', '-c', 'user.email=t@t.invalid', ...args])
}

// finished=false models interrupted checkout; commits=false models a finished empty clone.
function checkout(originUrl: string, { finished = true, commits = true } = {}): string {
  const root = mkdtempSync(join(tmpdir(), 'topo-saved-clone-target-'))
  roots.push(root)
  const path = join(root, 'topo')
  if (finished && !commits) {
    const source = join(root, 'empty-source')
    execFileSync('git', ['init', '-q', source])
    execFileSync('git', ['clone', '-q', source, path], { stdio: 'ignore' })
    git(path, 'remote', 'set-url', 'origin', originUrl)
  } else {
    execFileSync('git', ['init', '-q', path])
    git(path, 'remote', 'add', 'origin', originUrl)
  }
  if (!finished) {
    writeFileSync(join(path, '.git', 'HEAD'), 'ref: refs/heads/.invalid\n')
  } else if (commits) {
    git(path, 'commit', '-q', '--allow-empty', '-m', 'init')
  }
  return path
}

function saved(path: string, extra: Partial<Repo> = {}): Repo {
  return {
    id: 'saved',
    path,
    displayName: 'topo',
    badgeColor: '#fff',
    addedAt: 1,
    kind: 'git',
    ...extra
  }
}

const decide = (project: Repo, requested = url) =>
  reuseSavedCloneTarget(() => project, requested, LOCAL_EXECUTION_HOST_ID)

afterEach(() => {
  vi.unstubAllEnvs()
  for (const root of roots.splice(0)) {
    rmSync(root, { recursive: true, force: true })
  }
})

describe('reuseSavedCloneTarget', () => {
  it('reuses a finished clone of the same repo spelled differently', async () => {
    const project = saved(checkout('git@github.com:brandonhsz/Topoductor.git'))
    await expect(decide(project, 'https://github.com/brandonhsz/Topoductor')).resolves.toBe(project)
  })

  it('reuses a finished clone of an empty repository, whose HEAD is unborn', async () => {
    const project = saved(checkout(url, { commits: false }))
    await expect(decide(project)).resolves.toBe(project)
  })

  it('refuses an unborn clone without tracking metadata, as Git 2.25 leaves during fetch', async () => {
    const path = checkout(url, { finished: false })
    git(path, 'symbolic-ref', 'HEAD', 'refs/heads/master')
    await expect(decide(saved(path))).rejects.toThrow('already a Topo project')
  })

  it('matches the exact unborn branch when its name contains regex metacharacters', async () => {
    const path = checkout(url, { commits: false })
    const branch = 'release/v1.2+probe'
    git(path, 'symbolic-ref', 'HEAD', `refs/heads/${branch}`)
    git(path, 'config', `branch.${branch}.remote`, 'origin')
    git(path, 'config', `branch.${branch}.merge`, `refs/heads/${branch}`)
    await expect(decide(saved(path))).resolves.toMatchObject({ path })
    git(path, 'config', '--unset', `branch.${branch}.remote`)
    git(path, 'config', 'branch.release/v1x222probe.remote', 'origin')
    await expect(decide(saved(path))).rejects.toThrow('already a Topo project')
  })

  it('refuses an empty clone with duplicate origin URLs or incomplete tracking metadata', async () => {
    const path = checkout(url, { commits: false })
    git(path, 'remote', 'set-url', '--add', 'origin', url)
    await expect(decide(saved(path))).rejects.toThrow('already a Topo project')
    git(path, 'config', '--replace-all', 'remote.origin.url', url)
    const head = execFileSync('git', ['-C', path, 'symbolic-ref', '--short', 'HEAD'], {
      encoding: 'utf8'
    }).trim()
    git(path, 'config', '--unset', `branch.${head}.merge`)
    await expect(decide(saved(path))).rejects.toThrow('already a Topo project')
  })

  it('reuses a finished clone left on a detached HEAD', async () => {
    const path = checkout(url)
    git(path, 'update-ref', '--no-deref', 'HEAD', 'HEAD')
    const project = saved(path)
    await expect(decide(project)).resolves.toBe(project)
  })

  it('does not reuse a folder nested inside a clone of an empty repository', async () => {
    const nested = join(checkout(url, { commits: false }), 'topo')
    mkdirSync(nested)
    await expect(decide(saved(nested))).rejects.toThrow('already a Topo project')
  })

  it('refuses a finished clone of a different URL with the same folder name', async () => {
    const project = saved(checkout('https://github.com/me/topo.git'))
    await expect(decide(project)).rejects.toThrow('"topo" is already a Topo project')
  })

  it('refuses another HTTP port while the folder holds a clone, and keeps settings once it is deleted', async () => {
    const remoteUrl = 'https://git.example.com:8443/acme/topo.git'
    const otherPort = 'https://git.example.com:9443/acme/topo.git'
    const path = checkout(remoteUrl)
    const project = saved(path, {
      gitRemoteIdentity: {
        canonicalKey: 'git.example.com/acme/topo',
        remoteName: 'origin',
        remoteUrl
      }
    })
    const savedKeys = await getSavedProjectPathKeys(path)
    const check = (requested: string) =>
      checkCloneTarget(
        { url: requested, destination: dirname(path) },
        (keys) => (keys.some((key) => savedKeys.includes(key)) ? project : undefined),
        LOCAL_EXECUTION_HOST_ID
      )
    await expect(decide(project, remoteUrl)).resolves.toBe(project)
    await expect(decide(saved(path), otherPort)).rejects.toThrow('already a Topo project')
    await expect(check(remoteUrl)).resolves.toMatchObject({ status: 'free' })
    await expect(check(otherPort)).resolves.toMatchObject({
      status: 'taken',
      suggestedFolderName: 'topo-acme'
    })

    // The saved URL can be stale, so its port cannot refuse recreating a deleted folder.
    rmSync(path, { recursive: true })
    await expect(decide(project, otherPort)).resolves.toBeNull()
    await expect(check(otherPort)).resolves.toMatchObject({ status: 'free' })
  })

  it('matches ports that insteadOf sends to one server', async () => {
    const original = 'https://git.example.com/acme/topo.git'
    const path = checkout(original)
    const config = join(path, '..', 'gitconfig')
    writeFileSync(
      config,
      '[url "https://git.example.com:8443/"]\n  insteadOf = https://git.example.com/\n'
    )
    vi.stubEnv('GIT_CONFIG_GLOBAL', config)
    const project = saved(path)
    await expect(decide(project, original)).resolves.toBe(project)
    await expect(decide(project, 'https://git.example.com:8443/acme/topo.git')).resolves.toBe(
      project
    )
    await expect(decide(project, 'https://git.example.com:9443/acme/topo.git')).rejects.toThrow(
      'already a Topo project'
    )
  })

  it('ignores ports between SSH, HTTP and HTTPS URLs of one server', async () => {
    const requested = 'https://git.example.com:8443/acme/topo.git'
    const project = saved(checkout('git@git.example.com:acme/topo.git'))
    await expect(decide(project, requested)).resolves.toBe(project)
    git(project.path, 'remote', 'set-url', 'origin', 'http://git.example.com:3000/acme/topo.git')
    await expect(decide(project, requested)).resolves.toBe(project)
  })

  it('says the recorded repository differs without disclosing its credential-bearing URL', async () => {
    const project = saved(join(tmpdir(), 'topo-saved-clone-target-absent'), {
      gitRemoteIdentity: {
        canonicalKey: 'github.com/someone/topo',
        remoteName: 'origin',
        remoteUrl: 'https://synthetic-user:synthetic-secret@github.com/someone/topo.git'
      }
    })
    const result = decide(project)
    await expect(result).rejects.toThrow('recorded as a different repository')
    await expect(result).rejects.not.toThrow('synthetic-secret')
    await expect(result).rejects.not.toThrow(project.gitRemoteIdentity?.remoteUrl ?? '')
  })

  it('refuses a finished clone of a different local path, which does not normalize', async () => {
    const project = saved(checkout('/srv/other/topo'))
    await expect(decide(project, '/srv/mine/topo')).rejects.toThrow('already a Topo project')
  })

  it('does not reuse a clone that was killed before it finished', async () => {
    const identity = {
      canonicalKey: 'github.com/brandonhsz/Topoductor',
      remoteName: 'origin',
      remoteUrl: url
    }
    const path = checkout(url, { finished: false })
    await expect(decide(saved(path))).rejects.toThrow('already a Topo project')
    await expect(decide(saved(path, { gitRemoteIdentity: identity }))).resolves.toBeNull()
  })

  it('does not reuse a clone whose origin also lists another URL', async () => {
    const path = checkout('https://github.com/me/topo.git')
    git(path, 'remote', 'set-url', '--add', 'origin', url)
    await expect(decide(saved(path))).rejects.toThrow('already a Topo project')
  })

  it('refuses to re-clone into a fork project whose stored identity is its upstream', async () => {
    const path = join(tmpdir(), 'topo-saved-clone-target-deleted-fork')
    const upstream = {
      canonicalKey: 'github.com/brandonhsz/Topoductor',
      remoteName: 'upstream',
      remoteUrl: url
    }
    await expect(decide(saved(path, { gitRemoteIdentity: upstream }))).rejects.toThrow(
      'already a Topo project'
    )
  })

  it('does not reuse a folder that only sits inside a clone of the URL', async () => {
    const nested = join(checkout(url), 'topo')
    mkdirSync(nested)
    await expect(decide(saved(nested))).rejects.toThrow('already a Topo project')
  })
})
