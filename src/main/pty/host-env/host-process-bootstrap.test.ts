import { expect, it } from 'vitest'
import {
  claimHostMallocTunables,
  dropInheritedTopoIdentityEnv,
  withHostProcessBootstrap
} from './host-process-bootstrap'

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
