// Slack tokens and secrets at rest: AES-256-GCM under TOPO_CLOUD_SECRET_KEY, each bound to its row.
import { sealWithKey, unsealWithKey } from '../auth/opaque-tokens'
import { requireSlackSealingKey } from './slack-config'

export function sealSlackSecret(secret: string, context: string): string {
  return sealWithKey(requireSlackSealingKey(), secret, `slack\0${context}`)
}

/** Null when the key changed or the ciphertext isn't this row's. */
export function unsealSlackSecret(
  sealed: string | null | undefined,
  context: string
): string | null {
  return sealed ? unsealWithKey(requireSlackSealingKey(), sealed, `slack\0${context}`) : null
}
