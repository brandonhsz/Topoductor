export type CloudRepoRef = { id: string; displayName: string; path: string }

export class CloudAccountError extends Error {
  constructor(
    readonly code: 'not_found' | 'invalid_argument' | 'token_rejected' | 'vault_unavailable',
    message: string
  ) {
    super(message)
    this.name = 'CloudAccountError'
  }
}
