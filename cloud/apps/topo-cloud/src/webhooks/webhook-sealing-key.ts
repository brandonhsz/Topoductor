import { HttpError } from '../http/json-endpoint'

/**
 * The master key that seals webhook keys and signing secrets (AES-256-GCM): TOPO_CLOUD_SECRET_KEY as
 * 32 bytes in base64, base64url or hex. Null when unset, malformed, or webhooks are switched off
 * (TOPO_CLOUD_WEBHOOKS=0): then hello answers don't list `webhooks` and the routes refuse.
 */
export function webhookSealingKey(env: NodeJS.ProcessEnv = process.env): Buffer | null {
  return env.TOPO_CLOUD_WEBHOOKS === '0' ? null : cloudSecretKey(env)
}

/** TOPO_CLOUD_SECRET_KEY as 32 bytes, whatever is switched on; null when unset or malformed. */
export function cloudSecretKey(env: NodeJS.ProcessEnv = process.env): Buffer | null {
  const raw = env.TOPO_CLOUD_SECRET_KEY?.trim() ?? ''
  if (/^[0-9a-fA-F]{64}$/.test(raw)) {
    return Buffer.from(raw, 'hex')
  }
  if (/^[A-Za-z0-9+/_-]{43}=?$/.test(raw)) {
    const key = Buffer.from(raw, 'base64')
    return key.length === 32 ? key : null
  }
  return null
}

export function requireWebhookSealingKey(): Buffer {
  const key = webhookSealingKey()
  if (!key) {
    throw new HttpError(503, 'webhooks_unavailable')
  }
  return key
}
