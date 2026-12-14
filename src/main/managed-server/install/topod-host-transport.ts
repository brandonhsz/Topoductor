import type { SshTarget } from '../../../shared/remote-runtime/ssh/ssh-types'
import type { WslTopodHostTarget } from '../../wsl/topod/wsl-topod-host-target'
import type { RemoteInstallTransport } from './remote-install-transport'
import type { TopodLaunchDetach } from './topod-remote-launch'

/** Host target for in-place local Linux topod management without SSH or WSL. */
export type LocalTopodHostTarget = {
  readonly kind: 'local'
  readonly id: string
  readonly label: string
}

/** Only id/label have the same meaning across host kinds. */
export type TopodHostTarget = SshTarget | WslTopodHostTarget | LocalTopodHostTarget

export function isWslTopodHostTarget(target: TopodHostTarget): target is WslTopodHostTarget {
  return 'kind' in target && target.kind === 'wsl'
}

export function isLocalTopodHostTarget(target: TopodHostTarget): target is LocalTopodHostTarget {
  return 'kind' in target && target.kind === 'local'
}

export type TopodHostTransport = RemoteInstallTransport & {
  readonly cleanupTransport?: TopodHostTransport
  getTarget(): TopodHostTarget
  /** Absent on SSH, which detaches with nohup. */
  readonly topodLaunchDetach?: TopodLaunchDetach
  /** Pass client-only host facts at launch; SSH adds none. */
  readonly topodLaunchEnv?: (
    launch: TopodLaunchEnvRequest
  ) => Promise<readonly TopodLaunchEnvEntry[]>
  /** The same host with `signal` also cancelling every command; its cleanup transport stays uncancelled. */
  readonly withOperationSignal?: (signal: AbortSignal) => TopodHostTransport
  /** POSIX transport whose every host command first runs the fence statement. */
  readonly withCommandFence?: (fence: string) => TopodHostTransport
}

/** The slot being launched; entries only its own build understands must check the version. */
export type TopodLaunchEnvRequest = { readonly fullVersion: string }

/** `keep-existing` applies the value only when the launching shell has none, so a user's own setting wins. */
export type TopodLaunchEnvEntry = readonly [name: string, value: string, mode?: 'keep-existing']
