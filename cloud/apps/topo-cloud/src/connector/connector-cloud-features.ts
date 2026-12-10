import { CONNECTOR_CLOUD_WEBHOOKS_FEATURE } from '@topo-cloud/connector-contract'
import { githubCloudFeatures } from '../github/github-cloud-features'
import { webhookSealingKey } from '../webhooks/webhook-sealing-key'

// What a hello answer lists beyond the contract version (hello-messages.ts CONNECTOR_CLOUD_FEATURES).
// A machine uses only what is listed, so each phase adds its own here once it serves it.
const SERVED_FEATURES = [
  // Hosts with more than maxHelloBots bots stage them through PUT /v1/connector/bot-pages.
  'bots.pages'
]

export function connectorCloudFeatures(env: NodeJS.ProcessEnv = process.env): string[] {
  return [
    ...new Set([
      ...SERVED_FEATURES,
      // Only while webhooks are switched on and the sealing key is valid, as the contract asks.
      ...(webhookSealingKey(env) ? [CONNECTOR_CLOUD_WEBHOOKS_FEATURE] : []),
      ...githubCloudFeatures(env)
    ])
  ]
}
