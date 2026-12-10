// A caller's request as the cloud keeps it (webhook-envelope.ts): the hook's keys scrubbed out of
// everything, and no credential, signature, cookie or proxy-added header. Filters read this too.
import {
  WEBHOOK_ENVELOPE_LIMITS,
  redactWebhookKeys,
  webhookBodyFits,
  type WebhookCallView,
  type WebhookEnvelope,
  type WebhookEnvelopeBody
} from '@topo-cloud/connector-contract'
import { WEBHOOK_LIMITS } from './webhook-limits'

const DROPPED_HEADERS = new Set([
  'authorization',
  'proxy-authorization',
  'cookie',
  'set-cookie',
  'x-api-key',
  'api-key',
  'apikey',
  'x-auth-token',
  'x-access-token',
  'x-csrf-token',
  'forwarded',
  'via',
  'x-real-ip',
  'true-client-ip',
  'client-ip',
  'x-client-ip',
  'x-original-forwarded-for'
])
// Signatures (x-hub-signature-256, stripe-signature, webhook-signature...), credentials, and what a
// proxy or the platform adds in front of this app.
const DROPPED_HEADER_PATTERNS = [
  /signature/,
  /token/,
  /secret/,
  /password/,
  /^proxy-/,
  /^x-forwarded-/,
  /^x-vercel-/,
  /^x-middleware-/,
  /^cf-/,
  /^x-amzn-/,
  /^x-envoy-/,
  /^x-matched-path$/,
  /^x-invoke-/,
  /^x-nextjs-/
]

export function keptHeaders(headers: Headers): Record<string, string> {
  const kept: Record<string, string> = {}
  for (const [name, value] of headers) {
    const lower = name.toLowerCase()
    if (
      DROPPED_HEADERS.has(lower) ||
      DROPPED_HEADER_PATTERNS.some((pattern) => pattern.test(lower))
    ) {
      continue
    }
    kept[lower] = redactWebhookKeys(value).slice(0, WEBHOOK_ENVELOPE_LIMITS.maxHeaderValueLength)
  }
  return kept
}

function redactDeep(value: unknown): unknown {
  if (typeof value === 'string') {
    return redactWebhookKeys(value)
  }
  if (Array.isArray(value)) {
    return value.map(redactDeep)
  }
  if (typeof value === 'object' && value !== null) {
    return Object.fromEntries(
      Object.entries(value).map(([key, entry]) => [redactWebhookKeys(key), redactDeep(entry)])
    )
  }
  return value
}

function formValue(text: string): Record<string, string | string[]> {
  const form: Record<string, string | string[]> = {}
  for (const [key, value] of new URLSearchParams(text)) {
    const earlier = Object.hasOwn(form, key) ? form[key] : undefined
    form[key] =
      earlier === undefined ? value : [...(Array.isArray(earlier) ? earlier : [earlier]), value]
  }
  return form
}

/** The body as filters read it (scrubbed), or null when it is too deep or wide to read. */
export function readCallBody(contentType: string | null, raw: Buffer): WebhookEnvelopeBody | null {
  const text = raw.toString('utf8')
  const type = (contentType ?? '').split(';')[0]?.trim().toLowerCase() ?? ''
  let body: WebhookEnvelopeBody = { kind: 'text', value: redactWebhookKeys(text) }
  if (type === 'application/json' || type.endsWith('+json')) {
    try {
      body = { kind: 'json', value: JSON.parse(text) }
    } catch {
      return body
    }
  } else if (type === 'application/x-www-form-urlencoded') {
    body = { kind: 'form', value: formValue(text) }
  } else {
    return body
  }
  if (!webhookBodyFits(body.value)) {
    return null
  }
  return { ...body, value: redactDeep(body.value) } as WebhookEnvelopeBody
}

/** What webhook-matcher.ts reads. */
export function callView(
  headers: Record<string, string>,
  body: WebhookEnvelopeBody
): WebhookCallView {
  return { headers, body: body.value }
}

/** The envelope as stored: a body past maxStoredBodyBytes is kept as its cut text. */
export function storedEnvelope(input: {
  receivedAt: number
  contentType: string | null
  headers: Record<string, string>
  body: WebhookEnvelopeBody
}): WebhookEnvelope {
  const { maxStoredBodyBytes } = WEBHOOK_LIMITS
  const text = input.body.kind === 'text' ? input.body.value : JSON.stringify(input.body.value)
  const truncated = Buffer.byteLength(text) > maxStoredBodyBytes
  const body: WebhookEnvelopeBody = truncated
    ? {
        kind: 'text',
        value: Buffer.from(text).subarray(0, maxStoredBodyBytes).toString('utf8').replace(/�$/, '')
      }
    : input.body
  return {
    receivedAt: input.receivedAt,
    contentType: input.contentType?.slice(0, WEBHOOK_ENVELOPE_LIMITS.maxHeaderValueLength) ?? null,
    headers: input.headers,
    body,
    truncated
  }
}
