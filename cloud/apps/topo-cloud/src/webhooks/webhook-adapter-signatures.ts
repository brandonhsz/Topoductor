// The senders whose signatures this cloud checks (WEBHOOK_ADAPTERS), each as its own docs describe:
// an HMAC-SHA256 of the raw body (and, where the sender signs one, its timestamp and id).
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import type { WebhookAdapterId } from '@topo-cloud/connector-contract'
import { WEBHOOK_LIMITS } from './webhook-limits'

type SignedRequest = { headers: Headers; rawBody: Buffer; now: number }

function hmac(key: Buffer | string, payload: Buffer | string): Buffer {
  return createHmac('sha256', key).update(payload).digest()
}

function sameBytes(expected: Buffer, given: Buffer): boolean {
  return expected.length === given.length && timingSafeEqual(expected, given)
}

function hexMatches(expected: Buffer, hex: string | undefined): boolean {
  return (
    hex !== undefined && /^[0-9a-fA-F]+$/.test(hex) && sameBytes(expected, Buffer.from(hex, 'hex'))
  )
}

function withinTolerance(signedAtMs: number, now: number): boolean {
  return (
    Number.isFinite(signedAtMs) && Math.abs(now - signedAtMs) <= WEBHOOK_LIMITS.signatureToleranceMs
  )
}

// Standard Webhooks: webhook-signature "v1,<base64>" (space-separated) over "<id>.<timestamp>.<body>",
// keyed by the base64 after whsec_.
function standardValid(secret: string, { headers, rawBody, now }: SignedRequest): boolean {
  const id = headers.get('webhook-id')
  const timestamp = headers.get('webhook-timestamp')
  const signatures = headers.get('webhook-signature')
  if (!id || !timestamp || !signatures || !withinTolerance(Number(timestamp) * 1000, now)) {
    return false
  }
  const key = secret.startsWith('whsec_')
    ? Buffer.from(secret.slice(6), 'base64')
    : Buffer.from(secret)
  const expected = hmac(key, Buffer.concat([Buffer.from(`${id}.${timestamp}.`), rawBody]))
  return signatures
    .split(' ')
    .some(
      (entry) =>
        entry.startsWith('v1,') && sameBytes(expected, Buffer.from(entry.slice(3), 'base64'))
    )
}

// GitHub: X-Hub-Signature-256 "sha256=<hex>".
function githubValid(secret: string, { headers, rawBody }: SignedRequest): boolean {
  const header = headers.get('x-hub-signature-256') ?? ''
  return header.startsWith('sha256=') && hexMatches(hmac(secret, rawBody), header.slice(7))
}

// Sentry integrations: Sentry-Hook-Signature, the hex HMAC of the body.
function sentryValid(secret: string, { headers, rawBody }: SignedRequest): boolean {
  return hexMatches(hmac(secret, rawBody), headers.get('sentry-hook-signature') ?? undefined)
}

// Linear: Linear-Signature, the hex HMAC of the body; its webhookTimestamp (ms) must be recent.
function linearValid(secret: string, { headers, rawBody, now }: SignedRequest): boolean {
  if (!hexMatches(hmac(secret, rawBody), headers.get('linear-signature') ?? undefined)) {
    return false
  }
  try {
    const body = JSON.parse(rawBody.toString('utf8')) as { webhookTimestamp?: unknown }
    return typeof body.webhookTimestamp !== 'number' || withinTolerance(body.webhookTimestamp, now)
  } catch {
    return false
  }
}

// PagerDuty (v3): X-PagerDuty-Signature "v1=<hex>[,v1=<hex>]", one per active secret.
function pagerdutyValid(secret: string, { headers, rawBody }: SignedRequest): boolean {
  const expected = hmac(secret, rawBody)
  return (headers.get('x-pagerduty-signature') ?? '')
    .split(',')
    .map((entry) => entry.trim())
    .some((entry) => entry.startsWith('v1=') && hexMatches(expected, entry.slice(3)))
}

// Stripe: Stripe-Signature "t=<seconds>,v1=<hex>" over "<t>.<body>", keyed by the whole whsec_ secret.
function stripeValid(secret: string, { headers, rawBody, now }: SignedRequest): boolean {
  const parts = (headers.get('stripe-signature') ?? '')
    .split(',')
    .map((part) => part.trim().split('='))
  const timestamp = parts.find(([name]) => name === 't')?.[1]
  if (!timestamp || !withinTolerance(Number(timestamp) * 1000, now)) {
    return false
  }
  const expected = hmac(secret, Buffer.concat([Buffer.from(`${timestamp}.`), rawBody]))
  return parts.some(([name, value]) => name === 'v1' && hexMatches(expected, value))
}

const VERIFIERS: Record<WebhookAdapterId, (secret: string, request: SignedRequest) => boolean> = {
  standard: standardValid,
  github: githubValid,
  sentry: sentryValid,
  linear: linearValid,
  pagerduty: pagerdutyValid,
  stripe: stripeValid
}

export function adapterSignatureValid(
  adapter: WebhookAdapterId,
  secret: string,
  request: SignedRequest
): boolean {
  try {
    return VERIFIERS[adapter](secret, request)
  } catch {
    return false
  }
}

/** A secret Topo makes for the owner to paste into the sender: whsec_ base64 for Standard Webhooks, else hex. */
export function generateAdapterSecret(adapter: WebhookAdapterId): string {
  const bytes = randomBytes(32)
  return adapter === 'standard' ? `whsec_${bytes.toString('base64')}` : bytes.toString('hex')
}

// The sender's own id for one delivery, which a retry repeats.
const DELIVERY_ID_HEADERS: Record<WebhookAdapterId, string> = {
  standard: 'webhook-id',
  github: 'x-github-delivery',
  sentry: 'request-id',
  linear: 'linear-delivery',
  pagerduty: 'x-webhook-id',
  stripe: 'stripe-event-id'
}

/** What makes a retried call a duplicate: the sender's delivery id, a Stripe event's id, or Idempotency-Key. */
export function callDedupeKey(
  adapter: WebhookAdapterId | null,
  headers: Headers,
  body: unknown
): string | null {
  const fromSender = adapter ? headers.get(DELIVERY_ID_HEADERS[adapter]) : null
  const stripeEvent =
    adapter === 'stripe' && typeof body === 'object' && body !== null && 'id' in body
      ? body.id
      : undefined
  const key =
    fromSender ??
    (typeof stripeEvent === 'string' ? stripeEvent : null) ??
    headers.get('idempotency-key')
  return key ? key.slice(0, 256) : null
}
