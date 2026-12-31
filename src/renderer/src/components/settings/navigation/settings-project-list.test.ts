import { describe, expect, it } from 'vitest'
import { translate } from '@/i18n/i18n'
import type { Repo } from '#shared/repository/repo-types'
import { projectHostSetupProjectionFromRepos } from '#shared/project/host-setup/project-host-setup-projection'
import {
  countSettingsCheckoutMachines,
  formatSettingsCheckoutMachineList,
  groupSettingsCheckoutsByHost
} from './settings-checkout-list'

const upstream = { owner: 'example', repo: 'topo' }
const local: Repo = {
  id: 'topo',
  path: '/code/orca',
  displayName: 'topo',
  badgeColor: '',
  addedAt: 0,
  upstream
}
const clone = { ...local, id: 'topo-2', path: 'C:/Code/topo-2' }
const ssh = { ...local, id: 'remote', path: '/home/dev/topo', connectionId: 'devbox' }
const server: Repo = {
  ...local,
  id: 'server',
  path: '/srv/topo',
  executionHostId: 'runtime:server'
}

describe('settings checkout machine counts', () => {
  it('folds SSH and servers into one remote count and lists each machine', () => {
    const remotes = ['vm-c', 'vm-a', 'vm-b', 'vm-d', 'vm-e', 'vm-f'].map((name, index) => ({
      ...server,
      id: `server-${index}`,
      path: `/srv/topo-${index}`,
      executionHostId: `runtime:${name}` as const
    }))
    const repos = [
      local,
      clone,
      ssh,
      server,
      { ...server, id: 'server-2', path: '/srv/topo-2' },
      ...remotes
    ]
    const groups = groupSettingsCheckoutsByHost(projectHostSetupProjectionFromRepos(repos).setups)
    const labels = groups.map((group) =>
      group[0].hostId === 'local' ? 'This computer' : group[0].hostId.split(':')[1]
    )

    const counts = countSettingsCheckoutMachines(groups, labels)

    expect(counts.map(({ kind, count }) => [kind, count])).toEqual([
      ['local', 2],
      ['remote', 9]
    ])
    expect(formatSettingsCheckoutMachineList(counts[0], translate)).toBe('This computer (2)')
    expect(formatSettingsCheckoutMachineList(counts[1], translate)).toBe(
      '9 checkouts: devbox, server (2), vm-a, vm-b, vm-c, +3 more'
    )
  })
})
