export type Env = {
  ARTIFACTS: R2Bucket
  // Relay JWTs, verified like relay-edge: fetched JWKS (production) or an inline set (local, tests).
  RELAY_JWKS_URL?: string
  RELAY_JWKS?: string
  RELAY_AUTH_ISSUER?: string
  RELAY_JWT_AUDIENCE: string
  // HMAC key for the short-lived /v/ content URLs; >= 32 chars.
  VIEW_SIGNING_KEY: string
}

export function storeConfigError(env: Env): string | null {
  if (!env.ARTIFACTS) { return 'artifact_store_config_bucket' }
  if (!env.RELAY_JWT_AUDIENCE) { return 'artifact_store_config_audience' }
  if (env.RELAY_JWKS_URL && !env.RELAY_AUTH_ISSUER) { return 'artifact_store_config_issuer' }
  if (!env.VIEW_SIGNING_KEY || env.VIEW_SIGNING_KEY.length < 32) { return 'artifact_store_config_view_key' }
  return null
}
