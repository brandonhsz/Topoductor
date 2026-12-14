import { createHmac } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import {
  adapterSignatureValid,
  callDedupeKey,
  generateAdapterSecret
} from '../src/webhooks/webhook-adapter-signatures'

const NOW = 1_800_000_000_000
const body = Buffer.from(JSON.stringify({ webhookTimestamp: NOW, id: 'evt_1', data: { ok: true } }))
const hex = (key: Buffer | string, payload: Buffer | string) =>
  createHmac('sha256', key).update(payload).digest('hex')

function check(
  adapter: Parameters<typeof adapterSignatureValid>[0],
  secret: string,
  headers: Record<string, string>,
  now = NOW
) {
  return adapterSignatureValid(adapter, secret, {
    headers: new Headers(headers),
    rawBody: body,
    now
  })
}

describe('adapter signatures', () => {
  it('checks Standard Webhooks over id, timestamp and body', () => {
    const secret = generateAdapterSecret('standard')
    expect(secret).toMatch(/^whsec_/)
    const key = Buffer.from(secret.slice(6), 'base64')
    const timestamp = String(NOW / 1000)
    const signature = createHmac('sha256', key)
      .update(Buffer.concat([Buffer.from(`msg_1.${timestamp}.`), body]))
      .digest('base64')
    const headers = {
      'webhook-id': 'msg_1',
      'webhook-timestamp': timestamp,
      'webhook-signature': `v1,bad v1,${signature}`
    }
    expect(check('standard', secret, headers)).toBe(true)
    expect(check('standard', secret, headers, NOW + 10 * 60_000)).toBe(false)
    expect(check('standard', secret, { ...headers, 'webhook-id': 'msg_2' })).toBe(false)
  })

  it('checks GitHub, Sentry, Linear and PagerDuty body HMACs', () => {
    const sig = hex('s3cret', body)
    expect(check('github', 's3cret', { 'x-hub-signature-256': `sha256=${sig}` })).toBe(true)
    expect(check('github', 'other', { 'x-hub-signature-256': `sha256=${sig}` })).toBe(false)
    expect(check('sentry', 's3cret', { 'sentry-hook-signature': sig })).toBe(true)
    expect(check('linear', 's3cret', { 'linear-signature': sig })).toBe(true)
    expect(check('linear', 's3cret', { 'linear-signature': sig }, NOW + 10 * 60_000)).toBe(false)
    expect(check('pagerduty', 's3cret', { 'x-pagerduty-signature': `v1=00, v1=${sig}` })).toBe(true)
    expect(check('pagerduty', 's3cret', { 'x-pagerduty-signature': 'v1=00' })).toBe(false)
  })

  it('checks Stripe over its timestamp and body', () => {
    const t = String(NOW / 1000)
    const v1 = hex('whsec_abc', `${t}.${body.toString()}`)
    expect(check('stripe', 'whsec_abc', { 'stripe-signature': `t=${t},v1=${v1}` })).toBe(true)
    expect(
      check('stripe', 'whsec_abc', { 'stripe-signature': `t=${t},v1=${v1}` }, NOW + 10 * 60_000)
    ).toBe(false)
    expect(check('stripe', 'whsec_abc', { 'stripe-signature': `v1=${v1}` })).toBe(false)
  })

  it("dedupes on the sender's delivery id", () => {
    expect(callDedupeKey('github', new Headers({ 'x-github-delivery': 'd1' }), {})).toBe('d1')
    expect(callDedupeKey('stripe', new Headers(), { id: 'evt_1' })).toBe('evt_1')
    expect(callDedupeKey(null, new Headers({ 'idempotency-key': 'k' }), {})).toBe('k')
    expect(callDedupeKey(null, new Headers(), {})).toBeNull()
  })
})
