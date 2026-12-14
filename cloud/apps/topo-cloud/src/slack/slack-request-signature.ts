// Slack signs every Events API and interactivity request with the app's signing secret:
// `v0=` + HMAC-SHA256(secret, `v0:<timestamp>:<raw body>`), timestamps within five minutes.
import { createHmac, timingSafeEqual } from 'node:crypto'

const TOLERANCE_S = 5 * 60

export function slackSignature(secret: string, timestamp: string, body: string): string {
  return `v0=${createHmac('sha256', secret).update(`v0:${timestamp}:${body}`).digest('hex')}`
}

export function verifySlackSignature(
  secret: string,
  headers: Headers,
  body: string,
  now = Date.now()
): boolean {
  const timestamp = headers.get('x-slack-request-timestamp') ?? ''
  const signature = headers.get('x-slack-signature') ?? ''
  if (!/^\d{1,12}$/.test(timestamp) || Math.abs(now / 1000 - Number(timestamp)) > TOLERANCE_S) {
    return false
  }
  const expected = Buffer.from(slackSignature(secret, timestamp, body))
  const given = Buffer.from(signature)
  return given.length === expected.length && timingSafeEqual(given, expected)
}

/** The app's signed request body, or the response that refuses it. */
export async function readSignedSlackBody(
  request: Request,
  secret: string | null,
  now = Date.now()
): Promise<{ body: string } | { refused: Response }> {
  const body = await request.text()
  if (Buffer.byteLength(body) > 1024 * 1024) {
    return { refused: new Response('too large', { status: 413 }) }
  }
  if (!secret || !verifySlackSignature(secret, request.headers, body, now)) {
    return { refused: new Response('invalid signature', { status: 401 }) }
  }
  return { body }
}
