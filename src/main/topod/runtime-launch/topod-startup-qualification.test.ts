import { readFile, rm, stat, symlink, utimes, writeFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { TOPOD_MANAGED_ACTIVATION_ROOT_ENV } from '../../../shared/remote-runtime/serve-supervisor/topod-managed-launch-env'
import {
  consumeTopodStartupQualification,
  isQualifiableTopodSlot,
  topodStartupQualificationKey,
  topodStartupQualificationUnchangedBy,
  recordTopodStartupQualification
} from './topod-startup-qualification'
import { createQualifiableTopodSlot } from './testing/qualifiable-topod-slot-fixture'

const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  await Promise.all(cleanups.splice(0).map((cleanup) => cleanup()))
})

/** Same length and same mtime: only the inode change time tells the files apart. */
async function rewriteInPlace(path: string): Promise<void> {
  const before = await stat(path)
  const text = await readFile(path, 'utf8')
  await writeFile(path, text.replace(/^\/\//, '/*').replace(/\n$/, '*'))
  await utimes(path, before.atime, before.mtime)
}

describe('startup qualification of a standalone slot', () => {
  it('admits only a slot directly under the serving profile, or a managed one', async () => {
    const { userDataPath, slotDir } = await createQualifiableTopodSlot()
    const profile = { TOPO_USER_DATA: userDataPath }

    expect(await isQualifiableTopodSlot(slotDir, profile, undefined)).toBe(true)
    expect(
      await isQualifiableTopodSlot(
        slotDir,
        { TOPO_USER_DATA: join(userDataPath, 'other') },
        undefined
      )
    ).toBe(false)
    expect(
      await isQualifiableTopodSlot(
        join(userDataPath, '.topo-remote', 'runtimes'),
        profile,
        undefined
      )
    ).toBe(false)
    expect(await isQualifiableTopodSlot('/opt/topo-server/topod', profile, undefined)).toBe(false)

    // A data root configured through a link owns the same slots, whichever spelling the slot has.
    const alias = `${userDataPath}-alias`
    await symlink(userDataPath, alias)
    cleanups.push(() => rm(alias, { force: true }))
    const aliased = { TOPO_USER_DATA: alias }
    expect(await isQualifiableTopodSlot(slotDir, aliased, undefined)).toBe(true)
    expect(
      await isQualifiableTopodSlot(
        join(alias, '.topo-remote', basename(slotDir)),
        profile,
        undefined
      )
    ).toBe(true)
    expect(await isQualifiableTopodSlot('/opt/topo-server/topod', aliased, undefined)).toBe(false)
    expect(
      await isQualifiableTopodSlot(
        '/opt/topo-server/topod',
        { [TOPOD_MANAGED_ACTIVATION_ROOT_ENV]: '/x' },
        undefined
      )
    ).toBe(true)
  })

  it('vouches once for a slot the full check left untouched', async () => {
    const { slotDir, version } = await createQualifiableTopodSlot()

    const { key } = await topodStartupQualificationUnchangedBy(
      slotDir,
      version,
      async () => 'checked'
    )
    expect(key).not.toBeNull()
    await recordTopodStartupQualification(slotDir, key!)

    const atLaunch = await topodStartupQualificationKey(slotDir, version)
    expect(await consumeTopodStartupQualification(slotDir, atLaunch)).toBe(true)
    expect(await consumeTopodStartupQualification(slotDir, atLaunch)).toBe(false)
  })

  it('does not vouch when a file changed while the full check ran', async () => {
    const { slotDir, version, artifacts } = await createQualifiableTopodSlot()

    const { key } = await topodStartupQualificationUnchangedBy(slotDir, version, () =>
      rewriteInPlace(join(slotDir, artifacts[0]))
    )

    expect(key).toBeNull()
  })

  it.each(['artifact', 'runtime', 'environment'] as const)(
    'requires the full check again after the %s changes',
    async (changed) => {
      const { slotDir, version, artifacts, userDataPath } = await createQualifiableTopodSlot()
      const runtime = join(userDataPath, 'node')
      await writeFile(runtime, '// runtime 1\n')
      const env = { TMPDIR: '/tmp/one' }
      await recordTopodStartupQualification(
        slotDir,
        await topodStartupQualificationKey(slotDir, version, env, runtime)
      )

      if (changed === 'artifact') {
        await rewriteInPlace(join(slotDir, artifacts.at(-1)!))
      } else if (changed === 'runtime') {
        await rewriteInPlace(runtime)
      }
      const atLaunch = await topodStartupQualificationKey(
        slotDir,
        version,
        changed === 'environment' ? { TMPDIR: '/tmp/two' } : env,
        runtime
      )

      expect(await consumeTopodStartupQualification(slotDir, atLaunch)).toBe(false)
    }
  )

  it.each([
    ['TOPO_USE_RUST_PTY_HOST', { TOPO_USE_RUST_PTY_HOST: '1' }, { TOPO_USE_RUST_PTY_HOST: '0' }],
    [
      'TOPO_TERMINAL_HOST_BIN',
      { TOPO_TERMINAL_HOST_BIN: '/a/topo-terminal-host' },
      { TOPO_TERMINAL_HOST_BIN: '/b/topo-terminal-host' }
    ]
  ] as const)(
    'invalidates qualification when %s changes',
    async (_name, initialEnv, changedEnv) => {
      const { slotDir, version, userDataPath } = await createQualifiableTopodSlot()
      const runtime = join(userDataPath, 'node')
      await writeFile(runtime, '// runtime 1\n')
      await recordTopodStartupQualification(
        slotDir,
        await topodStartupQualificationKey(slotDir, version, initialEnv, runtime)
      )

      const atLaunch = await topodStartupQualificationKey(slotDir, version, changedEnv, runtime)
      expect(await consumeTopodStartupQualification(slotDir, atLaunch)).toBe(false)
    }
  )
})
