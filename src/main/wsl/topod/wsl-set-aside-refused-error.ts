import type { WslHostCodedText } from '#shared/remote-runtime/wsl-hosts/wsl-host-failure-copy'
import { topodLaunchBlockedCause } from '../../managed-server/activation/topod-launch-blocked'

/** A set-aside connect the guard refused; `cause` keeps the refusal for retry ladders. */
export class WslSetAsideRefusedError extends Error {
  constructor(
    readonly coded: WslHostCodedText,
    cause: unknown
  ) {
    super(coded.text, { cause })
    this.name = 'WslSetAsideRefusedError'
  }
}

/** Topo couldn't tell whether an earlier server stopped (or a set-aside try said why): offer the button. */
export function offersSetAsideLeftovers(error: unknown): boolean {
  return (
    error instanceof WslSetAsideRefusedError ||
    /^[FU]:UNKNOWN(:|$)/u.test(topodLaunchBlockedCause(error)?.reason ?? '')
  )
}
