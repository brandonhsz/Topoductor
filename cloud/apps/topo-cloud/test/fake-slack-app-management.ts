import { randomBytes } from 'node:crypto'
import type { FakeSlack } from './fake-slack'
import { SLACK_WEB, type FakeApp } from './fake-slack-app-records'

/** Methods called with a user's config token or an OAuth code; undefined for the bot's own methods. */
export async function answerAppManagementMethod(
  slack: FakeSlack,
  method: string,
  params: Record<string, string>,
  token: string | null
): Promise<Record<string, unknown> | undefined> {
  const configUser = token ? slack.configTokens.get(token) : undefined
  switch (method) {
    case 'tooling.tokens.rotate': {
      const owner = slack.refreshTokens.get(params.refresh_token ?? '')
      if (!owner) {
        return { ok: false, error: 'invalid_refresh_token' }
      }
      slack.refreshTokens.delete(params.refresh_token ?? '')
      const access = `xoxe.xoxp-${randomBytes(8).toString('hex')}`
      slack.configTokens.set(access, owner)
      const next = slack.refreshToken(owner.teamId, owner.userId)
      const now = Math.floor(Date.now() / 1000)
      return {
        ok: true,
        token: access,
        refresh_token: next,
        team_id: owner.teamId,
        user_id: owner.userId,
        iat: now,
        exp: now + 43_200
      }
    }
    case 'apps.manifest.create': {
      if (!configUser) {
        return { ok: false, error: 'invalid_auth' }
      }
      const manifest = JSON.parse(params.manifest ?? '{}') as Record<string, unknown>
      const app: FakeApp = {
        appId: `A${randomBytes(4).toString('hex').toUpperCase()}`,
        clientId: `${Date.now()}.${randomBytes(3).toString('hex')}`,
        clientSecret: randomBytes(16).toString('hex'),
        signingSecret: randomBytes(16).toString('hex'),
        manifest,
        botUserId: `UBOT${randomBytes(3).toString('hex').toUpperCase()}`
      }
      slack.apps.set(app.appId, app)
      return {
        ok: true,
        app_id: app.appId,
        credentials: {
          client_id: app.clientId,
          client_secret: app.clientSecret,
          verification_token: 'unused',
          signing_secret: app.signingSecret
        },
        oauth_authorize_url: `${SLACK_WEB}/oauth/v2/authorize?client_id=${app.clientId}`
      }
    }
    case 'apps.manifest.update': {
      const app = slack.apps.get(params.app_id ?? '')
      if (!configUser || !app) {
        return { ok: false, error: app ? 'invalid_auth' : 'app_not_found' }
      }
      const manifest = JSON.parse(params.manifest ?? '{}') as Record<string, unknown>
      const settings = manifest.settings as { event_subscriptions?: { request_url: string } }
      const requestUrl = settings.event_subscriptions?.request_url
      if (requestUrl) {
        const challenge = randomBytes(8).toString('hex')
        const answered = await slack.signedPost(
          app,
          requestUrl,
          JSON.stringify({ token: 'x', challenge, type: 'url_verification' })
        )
        const body = (await answered.json().catch(() => ({}))) as { challenge?: string }
        if (body.challenge !== challenge) {
          return {
            ok: false,
            error: 'invalid_manifest',
            errors: [{ message: 'request_url did not answer the challenge' }]
          }
        }
      }
      app.manifest = manifest
      return { ok: true, app_id: app.appId, permissions_updated: false }
    }
    case 'apps.icon.set': {
      const app = slack.apps.get(params.app_id ?? '')
      if (!app || !configUser) {
        return { ok: false, error: 'invalid_auth' }
      }
      app.icon = (app.icon ?? 0) + 1
      return { ok: true }
    }
    case 'oauth.v2.access': {
      const install = slack.installCodes.get(params.code ?? '')
      const app = [...slack.apps.values()].find((entry) => entry.clientId === params.client_id)
      if (
        !install ||
        !app ||
        app.clientSecret !== params.client_secret ||
        install.clientId !== app.clientId
      ) {
        return { ok: false, error: 'invalid_code' }
      }
      slack.installCodes.delete(params.code ?? '')
      app.botToken = `xoxb-${randomBytes(8).toString('hex')}`
      slack.botTokens.set(app.botToken, app)
      slack.users.set(app.botUserId, { name: 'bot', isBot: true })
      return {
        ok: true,
        access_token: app.botToken,
        token_type: 'bot',
        scope: 'chat:write',
        bot_user_id: app.botUserId,
        app_id: app.appId,
        team: { id: install.teamId, name: 'Acme' },
        authed_user: { id: install.installer }
      }
    }
    case 'openid.connect.token': {
      const claims = slack.openid.get(params.code ?? '')
      return claims
        ? {
            ok: true,
            access_token: `xoxp-oidc-${params.code}`,
            token_type: 'Bearer',
            id_token: `e30.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.sig`
          }
        : { ok: false, error: 'invalid_code' }
    }
    case 'openid.connect.userInfo': {
      const claims = slack.openid.get((token ?? '').replace('xoxp-oidc-', ''))
      return claims ? { ok: true, ...claims } : { ok: false, error: 'invalid_auth' }
    }
  }
  return undefined
}
