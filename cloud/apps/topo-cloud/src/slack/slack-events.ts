// POST /v1/slack/events/:appKey: a bot's app's Events API endpoint. Checked against that app's
// signing secret; url_verification is answered; Slack's retries of an event id run it once.
import { getDatabase } from '../database/topo-cloud-database'
import { appSigningSecret, readSlackAppByKey } from './slack-bot-app-records'
import { slackSealingKey } from './slack-config'
import { routeSlackEvent } from './slack-event-routing'
import { readSignedSlackBody } from './slack-request-signature'
import { slackString } from './slack-web-api'

const RECEIPT_RETENTION_MS = 24 * 60 * 60 * 1000

export type AppKeyParams = { params: Promise<{ appKey: string }> }

const ok = () => new Response(null, { status: 200 })

export async function receiveSlackEvent(
  request: Request,
  context: AppKeyParams,
  now = Date.now()
): Promise<Response> {
  if (!slackSealingKey()) {
    return new Response('Not Found', { status: 404 })
  }
  const { appKey } = await context.params
  const app = await readSlackAppByKey(appKey)
  if (!app) {
    return new Response('Not Found', { status: 404 })
  }
  const signed = await readSignedSlackBody(request, appSigningSecret(app), now)
  if ('refused' in signed) {
    return signed.refused
  }
  let envelope: Record<string, unknown>
  try {
    envelope = JSON.parse(signed.body) as Record<string, unknown>
  } catch {
    return new Response('bad request', { status: 400 })
  }
  if (envelope.type === 'url_verification') {
    return Response.json({ challenge: String(envelope.challenge ?? '') })
  }
  if (
    envelope.type !== 'event_callback' ||
    app.state !== 'installed' ||
    app.removedAt !== null ||
    (app.appId && envelope.api_app_id !== app.appId) ||
    envelope.team_id !== app.teamId
  ) {
    return ok()
  }
  const eventId = slackString(envelope.event_id)
  const db = await getDatabase()
  if (eventId) {
    const taken = await db.execute({
      sql: `INSERT INTO slack_event_receipts (app_key, event_id, received_at) VALUES (?, ?, ?)
            ON CONFLICT DO NOTHING`,
      args: [appKey, eventId, now]
    })
    if (taken.rowsAffected === 0) {
      return ok()
    }
  }
  try {
    await routeSlackEvent(app, envelope, now)
  } catch (error) {
    // Let Slack's retry run it again.
    if (eventId) {
      await db.execute({
        sql: 'DELETE FROM slack_event_receipts WHERE app_key = ? AND event_id = ?',
        args: [appKey, eventId]
      })
    }
    console.error('[slack] event failed', error)
    return new Response('failed', { status: 500 })
  }
  await db.execute({
    sql: 'DELETE FROM slack_event_receipts WHERE received_at < ?',
    args: [now - RECEIPT_RETENTION_MS]
  })
  return ok()
}
