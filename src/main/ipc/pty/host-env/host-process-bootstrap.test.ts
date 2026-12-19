import { expect, it } from 'vitest'
import {
  claimHostMallocTunables,
  dropInheritedTopoIdentityEnv,
  withHostProcessBootstrap
} from './host-process-bootstrap'
import { stripInheritedTopoIdentityEnv } from './inherited-topo-identity-env'

it('rejects copied and expired tokens before changing the host environment', () => {
  const env = { TOPO_PANE_KEY: 'pane', TOPO_HOST_MALLOC_TUNABLES: 'host', GLIBC_TUNABLES: 'host' }
  const original = { ...env }
  const expired = withHostProcessBootstrap(
    'daemon-entry',
    (host) => {
      expect(() => dropInheritedTopoIdentityEnv({ ...host })).toThrow()
      expect(() => claimHostMallocTunables({ ...host })).toThrow()
      return host
    },
    env
  )
  expect(() => dropInheritedTopoIdentityEnv(expired)).toThrow()
  expect(() => claimHostMallocTunables(expired)).toThrow()
  expect(env).toEqual(original)
})

it('sanitizes a fresh Windows child map and keeps standalone user shim overrides', () => {
  const env = Object.freeze({
    Topo_Pane_Key: 'pane',
    topo_agent_teams_team_id: 'team',
    Topo_Agent_Teams_Shim_Bin: 'shim',
    PaTh: 'bin'
  })
  expect(stripInheritedTopoIdentityEnv(env, 'win32')).toEqual({ PaTh: 'bin' })
  const override = { Topo_Agent_Teams_Shim_Bin: 'mine' }
  const child = stripInheritedTopoIdentityEnv(override, 'win32')
  expect(child).toEqual(override)
  expect(child).not.toBe(override)
  expect(stripInheritedTopoIdentityEnv(env, 'linux')).toEqual(env)
})
