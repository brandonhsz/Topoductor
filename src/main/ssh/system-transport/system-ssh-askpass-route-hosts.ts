import type { SshTarget } from '../../../shared/remote-runtime/ssh/ssh-types'
import {
  buildJumpHostSshGArgs,
  listJumpHosts,
  readEffectiveSshConfig
} from './forwarding/system-ssh-loopback-route-admission'
import { appendSshTargetDestinationArgs, type SystemSshBuildArgsOptions } from './system-ssh-args'

type EffectiveSshConfig = Map<string, string[]>

function setValue(config: EffectiveSshConfig, key: string): string | undefined {
  const value = config.get(key)?.[0]
  return value?.toLowerCase() === 'none' ? undefined : value
}

/** `user@host` as ssh words it in a password question; it lowercases the host. */
function askedAccount(config: EffectiveSshConfig): string | null {
  const user = setValue(config, 'user')
  const host = setValue(config, 'hostkeyalias') ?? setValue(config, 'hostname')
  return user && host ? `${user}@${host}`.toLowerCase() : null
}

/** Whether a password question can only come from one host of the route; any doubt is a no. */
export async function routeHostsAskDistinctly(
  sshPath: string,
  target: SshTarget,
  options: SystemSshBuildArgsOptions
): Promise<boolean> {
  const destinationArgs = options.configFile ? ['-F', options.configFile] : []
  appendSshTargetDestinationArgs(destinationArgs, target, { ...options, loopbackRoute: undefined })
  const destination = await readEffectiveSshConfig(sshPath, destinationArgs)
  // A ProxyCommand can start any ssh, and that ssh inherits this askpass.
  if (!destination || setValue(destination, 'proxycommand')) {
    return false
  }
  const jumps = await Promise.all(
    listJumpHosts(destination).map((jump) =>
      readEffectiveSshConfig(sshPath, buildJumpHostSshGArgs(jump, options))
    )
  )
  const accounts = new Set([askedAccount(destination)])
  for (const jump of jumps) {
    if (!jump || setValue(jump, 'proxycommand') || setValue(jump, 'proxyjump')) {
      return false
    }
    accounts.add(askedAccount(jump))
  }
  return !accounts.has(null) && accounts.size === jumps.length + 1
}
