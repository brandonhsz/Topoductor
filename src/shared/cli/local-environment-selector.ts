import { normalizeTypedName } from '../text/typed-name-normalization'

/** `--environment local`: the caller's own Topo, even over an ambient TOPO_ENVIRONMENT or pairing code. */
export const LOCAL_ENVIRONMENT = 'local'

export function isLocalEnvironmentSelector(value: unknown): value is string {
  return typeof value === 'string' && normalizeTypedName(value) === LOCAL_ENVIRONMENT
}
