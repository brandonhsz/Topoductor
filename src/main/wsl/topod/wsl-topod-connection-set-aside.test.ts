// #80537: only an unclear earlier server offers "Set aside old server files…", and only that press sets files aside.
import { expect, it, vi } from 'vitest'
import type { TopodHostTransport } from '../../managed-server/install/topod-host-transport'
import { TopodLaunchBlockedError } from '../../managed-server/activation/topod-launch-blocked'
import type { WslTopodDeployOptions } from './wsl-topod-launch-contract'
import type { WslTopodConnectionStatus } from './wsl-topod-connection-status'
import { WslTopodConnectionManager } from './wsl-topod-connection'

function managerRefusing(reason: (options: WslTopodDeployOptions) => string) {
  const statuses: WslTopodConnectionStatus[] = []
  const deploys: (boolean | undefined)[] = []
  const manager = new WslTopodConnectionManager({
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the stubbed deploy never uses it
    createTransport: () => ({}) as TopodHostTransport,
    onChange: (_distro, _connection, status) => statuses.push(status),
    deployAndLaunch: async (_distro, options) => {
      deploys.push(options.setAsideLeftovers)
      await Promise.resolve()
      throw new TopodLaunchBlockedError(reason(options), false)
    }
  })
  return { manager, statuses, deploys }
}

it.each([
  ['U:UNKNOWN', true],
  ['F:UNKNOWN:11', true],
  ['U:BUSY', false],
  ['U:REFUSED', false],
  ['S2', false]
])('a connect refused with %s offers it: %s', async (reason, offered) => {
  const { manager, statuses } = managerRefusing(() => reason)
  await expect(manager.ensure('Ubuntu')).rejects.toThrow()
  expect(statuses.at(-1)).toMatchObject({ state: 'failed' })
  expect(statuses.at(-1)).toEqual(
    offered
      ? expect.objectContaining({ leftoverServerFiles: true })
      : expect.not.objectContaining({ leftoverServerFiles: true })
  )
})

it('runs its own connect behind a pending one, and says what to do when refused', async () => {
  const { manager, statuses, deploys } = managerRefusing((options) =>
    options.setAsideLeftovers ? 'HELD:S:4242' : 'U:UNKNOWN'
  )
  const plain = manager.ensure('Ubuntu')
  const setAside = manager.ensure('Ubuntu', { setAsideLeftovers: true })
  await expect(plain).rejects.toBeInstanceOf(TopodLaunchBlockedError)
  await expect(setAside).rejects.toMatchObject({ coded: { code: 'setAsideServerRunning' } })
  expect(deploys).toEqual([undefined, true])
  await vi.waitFor(() =>
    expect(statuses.at(-1)).toMatchObject({
      state: 'failed',
      reasonCode: 'setAsideServerRunning',
      reasonParams: { distro: 'Ubuntu', pid: 4242 },
      leftoverServerFiles: true
    })
  )
})
