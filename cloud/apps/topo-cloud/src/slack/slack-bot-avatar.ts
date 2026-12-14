// A bot's picture as its Slack apps' icon (apps.icon.set, with the config grant that made each app).
// A mascot is kept as chosen; this cloud holds no mascot images, so its apps keep their icon.
import { ConnectorBotAvatarRequestSchema } from '@topo-cloud/connector-contract'
import type { ConnectorCaller } from '../connector/connector-tokens'
import { getDatabase } from '../database/topo-cloud-database'
import { HttpError } from '../http/json-endpoint'
import { readBotSlackApps } from './slack-bot-app-records'
import { requireCallerBot } from './slack-bot-app-setup'
import { slackSealingKey } from './slack-config'
import { slackGrant, withSlackGrant } from './slack-grants'
import { slackApi } from './slack-web-api'

/** The Slack part of PUT …/bots/:botId/avatar; one sent twice sets each icon once. */
export async function setSlackBotAvatar(
  caller: ConnectorCaller,
  botId: string,
  body: unknown
): Promise<void> {
  const avatar = ConnectorBotAvatarRequestSchema.safeParse(body)
  if (!avatar.success) {
    throw new HttpError(400, 'invalid_request')
  }
  if (!slackSealingKey()) {
    return
  }
  await requireCallerBot(caller, botId)
  const chosen = JSON.stringify(
    avatar.data.kind === 'mascot'
      ? { kind: 'mascot', id: avatar.data.id }
      : { kind: 'upload', version: avatar.data.version }
  )
  const db = await getDatabase()
  for (const app of await readBotSlackApps(caller.userId, botId)) {
    if (!app.appId || app.row.avatar_json === chosen) {
      continue
    }
    if (avatar.data.kind === 'upload') {
      try {
        const grant = await slackGrant(app.grantUserId, app.teamId)
        const form = new FormData()
        form.set('app_id', app.appId)
        form.set(
          'file',
          new Blob([Buffer.from(avatar.data.png, 'base64')], { type: 'image/png' }),
          'icon.png'
        )
        await withSlackGrant(grant, (token) => slackApi('apps.icon.set', {}, token, form))
      } catch (error) {
        // The next upload tries again; the bot works with its old icon meanwhile.
        console.warn(
          '[slack] icon not set',
          app.appKey,
          error instanceof Error ? error.message : error
        )
        continue
      }
    }
    await db.execute({
      sql: 'UPDATE slack_bot_apps SET avatar_json = ? WHERE app_key = ?',
      args: [chosen, app.appKey]
    })
  }
}
