import { WSL_HOST_ENVIRONMENT_ID_PREFIX } from '#shared/remote-runtime/wsl-hosts/wsl-host-environment-id'
import { wslDistroHolderKey } from '../discovery/wsl-distro-holder-record'
import type { WslTopodHostTarget } from './wsl-topod-host-target'

/** Every registered WSL host's environment id. */
export function defaultWslTopodEnvironmentId(distro: string): string {
  return `${WSL_HOST_ENVIRONMENT_ID_PREFIX}${wslDistroHolderKey(distro)}`
}

/** The deploy target for a distro; an explicit environment id or label wins. */
export function wslTopodHostTarget(
  distro: string,
  options: { environmentId?: string; label?: string }
): WslTopodHostTarget {
  return {
    kind: 'wsl',
    id: options.environmentId ?? defaultWslTopodEnvironmentId(distro),
    distro,
    label: options.label ?? distro
  }
}
