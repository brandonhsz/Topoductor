import { linearEndpoint } from '../../../../src/linear/linear-endpoint'
import { receiveLinearWebhook } from '../../../../src/linear/linear-webhook-receiver'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
// Linear wants an answer within 5 seconds; the work here is a few queries and one Linear call.
export const maxDuration = 30

/** Topo's Linear app's webhook (Issue, Comment, AgentSessionEvent, OAuthApp). */
export const POST = linearEndpoint((config, request) => receiveLinearWebhook(config, request))
