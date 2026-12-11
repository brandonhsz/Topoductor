import type { CloudWebSessionHost } from './cloud-web-session-host'

type RegisteredHost = Pick<
  CloudWebSessionHost,
  'startSession' | 'mintLink' | 'stopSession' | 'liveSessions'
>

// The desktop or `topo serve` installs its host here once Topo Cloud is set up; null before then.
let registered: RegisteredHost | null = null

export function setCloudWebSessionHost(host: RegisteredHost | null): void {
  registered = host
}

export function getCloudWebSessionHost(): RegisteredHost | null {
  return registered
}
