// POST /hooks/:hookId (key as Bearer) and /hooks/:hookId/:key: a caller's request, checked, scrubbed,
// filtered by the hook's rule, held to the run caps, and queued for the hook's host.
import {
  WEBHOOK_ENVELOPE_LIMITS,
  matchesWebhookCall,
  webhookCallSubject,
  type WebhookReceiptStatus
} from '@topo-cloud/connector-contract'
import { HttpError, jsonResponse } from '../http/json-endpoint'
import { adapterSignatureValid, callDedupeKey } from './webhook-adapter-signatures'
import { callView, keptHeaders, readCallBody, storedEnvelope } from './webhook-call-envelope'
import {
  callIdForDedupeKey,
  callsInLastHour,
  noticeOnce,
  pruneHookCalls,
  recordCall,
  tallyRequest
} from './webhook-calls'
import { hookKeyMatches, readHook, unsealHookSecret, type HookRow } from './webhook-hooks'
import { WEBHOOK_LIMITS } from './webhook-limits'
import { requireWebhookSealingKey } from './webhook-sealing-key'

// Refused requests in an hour that make one notice to the host's owner.
const REFUSAL_BURST = 10

function receipt(callId: string, status: WebhookReceiptStatus): Response {
  return jsonResponse({ callId, status })
}

async function refuse(hook: HookRow, status: number, code: string, now: number): Promise<never> {
  const refused = await tallyRequest(hook.hookId, 'refused', now)
  if (refused >= REFUSAL_BURST) {
    await noticeOnce(hook, 'refusal_burst', refused, now)
  }
  throw new HttpError(status, code)
}

async function readCappedBody(request: Request): Promise<Buffer | null> {
  const { maxBodyBytes } = WEBHOOK_ENVELOPE_LIMITS
  if (Number(request.headers.get('content-length') ?? 0) > maxBodyBytes) {
    return null
  }
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of request.body ?? []) {
    size += chunk.byteLength
    if (size > maxBodyBytes) {
      return null
    }
    chunks.push(Buffer.from(chunk))
  }
  return Buffer.concat(chunks)
}

function presentedKey(request: Request, pathKey: string | null): string | null {
  if (pathKey !== null) {
    return pathKey
  }
  return /^Bearer (\S+)$/.exec(request.headers.get('authorization') ?? '')?.[1] ?? null
}

export async function receiveHookCall(
  request: Request,
  hookId: string,
  pathKey: string | null,
  now = Date.now()
): Promise<Response> {
  const sealingKey = requireWebhookSealingKey()
  const hook = await readHook(hookId)
  if (!hook || hook.state === 'deleted') {
    throw new HttpError(404, 'webhook_not_found')
  }
  if (!hookKeyMatches(hook, presentedKey(request, pathKey), now)) {
    return refuse(hook, 401, 'invalid_key', now)
  }
  const raw = await readCappedBody(request)
  if (!raw) {
    return refuse(hook, 413, 'request_too_large', now)
  }
  const secret = hook.adapter ? unsealHookSecret(sealingKey, hook) : null
  const signatureValid =
    hook.adapter !== null &&
    secret !== null &&
    adapterSignatureValid(hook.adapter, secret, { headers: request.headers, rawBody: raw, now })
  if (hook.adapter && !signatureValid) {
    return refuse(hook, 401, 'invalid_signature', now)
  }
  const contentType = request.headers.get('content-type')
  const body = readCallBody(contentType, raw)
  if (!body) {
    return refuse(hook, 400, 'body_too_complex', now)
  }
  await pruneHookCalls(hook.hookId, now)
  const headers = keptHeaders(request.headers)
  const envelope = storedEnvelope({ receivedAt: now, contentType, headers, body })
  const dedupeKey = callDedupeKey(hook.adapter, request.headers, body.value)
  const duplicateOf = async () => {
    const earlier = dedupeKey ? await callIdForDedupeKey(hook.hookId, dedupeKey) : null
    await tallyRequest(hook.hookId, 'duplicate', now)
    return earlier ? receipt(earlier, 'duplicate') : jsonResponse({ error: 'duplicate' }, 409)
  }
  if (dedupeKey && (await callIdForDedupeKey(hook.hookId, dedupeKey))) {
    return duplicateOf()
  }
  const record = async (
    state: 'queued' | 'ignored' | 'paused',
    extra: { reason?: string; subject?: string }
  ) => {
    const callId = await recordCall(
      hook,
      { envelope, state, dedupeKey, signatureValid, ...extra },
      now
    )
    return callId ? receipt(callId, state) : duplicateOf()
  }
  if (hook.state === 'paused') {
    return record('paused', {})
  }
  // Pending: its host hasn't listed the rule yet; orphaned: its host no longer does.
  if (hook.state !== 'live' || !hook.rule) {
    return record('ignored', { reason: hook.state })
  }
  const view = callView(headers, body)
  if (!matchesWebhookCall(hook.rule, view)) {
    return record('ignored', { reason: 'filtered' })
  }
  const admitted = await callsInLastHour(hook, 'received_at', now)
  if (admitted.hook >= hook.runCap || admitted.account >= WEBHOOK_LIMITS.accountRunsPerHour) {
    await tallyRequest(hook.hookId, 'over_budget', now)
    await noticeOnce(hook, 'cap_reached', Math.max(admitted.hook, admitted.account), now)
    throw new HttpError(429, 'over_budget', {}, { 'retry-after': '60' })
  }
  return record('queued', { subject: webhookCallSubject(hook.rule, view) })
}
