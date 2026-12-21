import type { SshConnectionState } from '../../../shared/remote-runtime/ssh/ssh-types'

export type SshCredentialKind = 'passphrase' | 'password' | 'keyboard-interactive'

export type SshConnectionCallbacks = {
  onStateChange: (targetId: string, state: SshConnectionState) => void
  // Preserve RFC4256 echo flags so the UI hides secret challenge responses.
  onCredentialRequest?: (
    targetId: string,
    kind: SshCredentialKind,
    detail: string,
    echo?: boolean,
    signal?: AbortSignal,
    /** Closes the question without counting as a decline: whatever asked it is gone. */
    askerGone?: AbortSignal
  ) => Promise<string | null>
}
