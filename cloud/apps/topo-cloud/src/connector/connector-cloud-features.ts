import { CONNECTOR_CLOUD_WEBHOOKS_FEATURE } from '@topo-cloud/connector-contract'
import { webhookSealingKey } from '../webhooks/webhook-sealing-key'
import { enabledSourceHandlers } from './connector-source-handlers'

// What a hello answer lists beyond the contract version (hello-messages.ts CONNECTOR_CLOUD_FEATURES).
// A machine uses only what is listed, so each phase adds its own here once it serves it.
const SERVED_FEATURES = [
  // Hosts with more than maxHelloBots bots stage them through PUT /v1/connector/bot-pages.
  'bots.pages'
]

// Features a machine applies to every source at once (src/shared/connector-cloud-features.ts):
// `actions` and `places` gate the CLI's verbs for all of them, `refs` rewrites every rule's places
// and subjects into refs through find, and the trigger fields change how every rule is written. Listed
// only while every enabled source serves them; each source's other features are its own.
export const SHARED_SOURCE_FEATURES: ReadonlySet<string> = new Set([
  'actions',
  'refs',
  'places',
  'triggers.people',
  'triggers.except',
  'triggers.inThread'
])

export function connectorCloudFeatures(env: NodeJS.ProcessEnv = process.env): string[] {
  const sources = enabledSourceHandlers(env).map(([, handler]) => handler.features)
  const shared = [...SHARED_SOURCE_FEATURES].filter(
    (feature) => sources.length > 0 && sources.every((features) => features.includes(feature))
  )
  const own = sources.flatMap((features) =>
    features.filter((feature) => !SHARED_SOURCE_FEATURES.has(feature))
  )
  return [
    ...new Set([
      ...SERVED_FEATURES,
      // Only while webhooks are switched on and the sealing key is valid, as the contract asks.
      ...(webhookSealingKey(env) ? [CONNECTOR_CLOUD_WEBHOOKS_FEATURE] : []),
      ...shared,
      ...own
    ])
  ]
}
