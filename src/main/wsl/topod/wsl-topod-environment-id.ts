import { wslDistroHolderKey } from '../discovery/wsl-distro-holder-record'
import type { WslTopodHostTarget } from './wsl-topod-host-target'

const WSL_TOPOD_ENVIRONMENT_ID_PREFIX = 'wsl:'

/** Every registered WSL host's environment id. */
export function defaultWslTopodEnvironmentId(distro: string): string {
  return `${WSL_TOPOD_ENVIRONMENT_ID_PREFIX}${wslDistroHolderKey(distro)}`
}

/** Synchronous, for callers that only hold an environment id. */
export function isWslTopodEnvironmentId(environmentId: string): boolean {
  return environmentId.startsWith(WSL_TOPOD_ENVIRONMENT_ID_PREFIX)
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
