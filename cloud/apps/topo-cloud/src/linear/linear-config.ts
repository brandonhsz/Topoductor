import { webhookSealingKey } from '../webhooks/webhook-sealing-key'

/** Topo's Linear OAuth app, as the owner registered it, and the key its tokens are sealed under. */
export type LinearConfig = {
  clientId: string
  clientSecret: string
  webhookSecret: string
  sealingKey: Buffer
}

// Linear's own endpoints; tests stub fetch, never these.
export const LINEAR_AUTHORIZE_URL = 'https://linear.app/oauth/authorize'
export const LINEAR_TOKEN_URL = 'https://api.linear.app/oauth/token'
export const LINEAR_REVOKE_URL = 'https://api.linear.app/oauth/revoke'
export const LINEAR_GRAPHQL_URL = 'https://api.linear.app/graphql'

/**
 * Null while Linear is off: any of LINEAR_CLIENT_ID, LINEAR_CLIENT_SECRET, LINEAR_WEBHOOK_SECRET or
 * a valid TOPO_CLOUD_SECRET_KEY missing, or TOPO_CLOUD_LINEAR=0. Every Linear route then answers a bare 404.
 */
export function linearConfig(env: NodeJS.ProcessEnv = process.env): LinearConfig | null {
  if (env.TOPO_CLOUD_LINEAR === '0') {
    return null
  }
  const clientId = env.LINEAR_CLIENT_ID?.trim()
  const clientSecret = env.LINEAR_CLIENT_SECRET?.trim()
  const webhookSecret = env.LINEAR_WEBHOOK_SECRET?.trim()
  // The secret key is shared with webhooks, but Linear doesn't follow webhooks' own switch.
  const sealingKey = webhookSealingKey({ ...env, TOPO_CLOUD_WEBHOOKS: undefined })
  if (!clientId || !clientSecret || !webhookSecret || !sealingKey) {
    return null
  }
  return { clientId, clientSecret, webhookSecret, sealingKey }
}

/** What a route answers while Linear is off: the desktop reads a bare 404 as "Linear is coming soon". */
export function linearOffResponse(): Response {
  return new Response('Not Found', { status: 404, headers: { 'cache-control': 'no-store' } })
}
