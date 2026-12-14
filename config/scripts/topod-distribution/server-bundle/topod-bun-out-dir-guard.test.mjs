import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { assertSafeTopodBunOutDir } from './topod-bun-out-dir-guard.mjs'

const dirs = []

afterEach(() => {
  for (const dir of dirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true })
  }
})

describe('assertSafeTopodBunOutDir', () => {
  it('allows subdirectories under repo out/, tmpdir, and RUNNER_TEMP', () => {
    const sandbox = mkdtempSync(join(tmpdir(), 'topod-out-guard-'))
    dirs.push(sandbox)
    const root = join(sandbox, 'repo')
    const tmp = join(sandbox, 'tmp')
    const runnerTemp = join(sandbox, 'runner-temp')
    mkdirSync(join(root, 'out'), { recursive: true })
    mkdirSync(tmp, { recursive: true })
    mkdirSync(runnerTemp, { recursive: true })

    expect(() =>
      assertSafeTopodBunOutDir(join(root, 'out', 'topod-bun'), {
        root,
        tmpDir: tmp,
        homeDir: sandbox
      })
    ).not.toThrow()
    expect(() =>
      assertSafeTopodBunOutDir(join(tmp, 'topod-bun-smoke'), {
        root,
        tmpDir: tmp,
        homeDir: sandbox
      })
    ).not.toThrow()
    expect(() =>
      assertSafeTopodBunOutDir(join(runnerTemp, 'bun-topod'), {
        root,
        tmpDir: tmp,
        homeDir: sandbox,
        runnerTemp
      })
    ).not.toThrow()
  })

  it('refuses filesystem root, repo root, home dir, base out/ dir, and arbitrary paths', () => {
    const sandbox = mkdtempSync(join(tmpdir(), 'topod-out-guard-'))
    dirs.push(sandbox)
    const root = join(sandbox, 'repo')
    const tmp = join(sandbox, 'tmp')
    const home = join(sandbox, 'home')
    const unrelated = join(sandbox, 'unrelated')
    mkdirSync(join(root, 'out'), { recursive: true })
    mkdirSync(tmp, { recursive: true })
    mkdirSync(home, { recursive: true })
    mkdirSync(unrelated, { recursive: true })

    const opts = { root, tmpDir: tmp, homeDir: home }
    expect(() => assertSafeTopodBunOutDir('/', opts)).toThrow(/filesystem root/i)
    expect(() => assertSafeTopodBunOutDir(root, opts)).toThrow(/repository root/i)
    expect(() => assertSafeTopodBunOutDir(home, opts)).toThrow(/home directory/i)
    expect(() => assertSafeTopodBunOutDir(join(root, 'out'), opts)).toThrow(/base directory/i)
    expect(() => assertSafeTopodBunOutDir(tmp, opts)).toThrow(/base directory/i)
    expect(() => assertSafeTopodBunOutDir(unrelated, opts)).toThrow(
      /Refusing to recursively delete/i
    )
    expect(() => assertSafeTopodBunOutDir(join(root, 'out', '..', 'unrelated'), opts)).toThrow(
      /Refusing to recursively delete/i
    )
  })

  it('refuses an ancestor of the repo or home even inside an allowed root or with opt-in', () => {
    const sandbox = mkdtempSync(join(tmpdir(), 'topod-out-guard-'))
    dirs.push(sandbox)
    const work = join(sandbox, 'work')
    const root = join(work, 'repo')
    const home = join(work, 'home')
    mkdirSync(join(root, 'out'), { recursive: true })
    mkdirSync(home, { recursive: true })
    writeFileSync(join(work, '.build-hash'), 'abc123\n')

    // tmpDir is the sandbox, so `work` would otherwise pass as a tmp subdirectory.
    const opts = { root, tmpDir: sandbox, homeDir: home, allowUnsafe: true }
    expect(() => assertSafeTopodBunOutDir(work, opts)).toThrow(/contains/i)
    expect(() => assertSafeTopodBunOutDir(join(root, 'out', 'topod-bun'), opts)).not.toThrow()
  })

  it('allows an existing directory outside out/ only with a build marker or explicit opt-in', () => {
    const sandbox = mkdtempSync(join(tmpdir(), 'topod-out-guard-'))
    dirs.push(sandbox)
    const root = join(sandbox, 'repo')
    const tmp = join(sandbox, 'tmp')
    const custom = join(sandbox, 'custom-dir')
    mkdirSync(join(root, 'out'), { recursive: true })
    mkdirSync(tmp, { recursive: true })
    mkdirSync(custom, { recursive: true })

    const opts = { root, tmpDir: tmp, homeDir: join(sandbox, 'home') }
    expect(() => assertSafeTopodBunOutDir(custom, opts)).toThrow(/Refusing to recursively delete/i)
    expect(() => assertSafeTopodBunOutDir(custom, { ...opts, allowUnsafe: true })).not.toThrow()

    writeFileSync(join(custom, '.build-hash'), 'abc123\n')
    expect(() => assertSafeTopodBunOutDir(custom, opts)).not.toThrow()
  })

  it('canonicalizes multi-level nonexistent --out-dir paths under symlinked roots', () => {
    const sandbox = mkdtempSync(join(tmpdir(), 'topod-out-guard-symlink-'))
    dirs.push(sandbox)
    const realTmp = join(sandbox, 'real-tmp')
    const linkTmp = join(sandbox, 'link-tmp')
    const realRoot = join(sandbox, 'real-repo')
    const linkRoot = join(sandbox, 'link-repo')
    mkdirSync(realTmp, { recursive: true })
    mkdirSync(realRoot, { recursive: true })
    symlinkSync(realTmp, linkTmp)
    symlinkSync(realRoot, linkRoot)

    // Neither `stage/` nor `stage/topod-bun` exists yet under the symlinked tmp root.
    expect(() =>
      assertSafeTopodBunOutDir(join(linkTmp, 'stage', 'nested', 'topod-bun'), {
        root: realRoot,
        tmpDir: realTmp,
        homeDir: join(sandbox, 'home')
      })
    ).not.toThrow()

    // `out/` does not exist yet in a fresh checkout under a symlinked repo path.
    expect(() =>
      assertSafeTopodBunOutDir(join(linkRoot, 'out', 'topod-bun'), {
        root: realRoot,
        tmpDir: realTmp,
        homeDir: join(sandbox, 'home')
      })
    ).not.toThrow()
  })
})
