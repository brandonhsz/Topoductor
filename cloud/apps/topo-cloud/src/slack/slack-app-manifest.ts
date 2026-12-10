// The manifest each bot's own Slack app is made from. Bump SLACK_MANIFEST_REV with any change to
// scopes or events, so an older app reads updateNeeded and setting it up again updates it.
export const SLACK_MANIFEST_REV = 1

export const SLACK_BOT_SCOPES = [
  'app_mentions:read',
  'channels:history',
  'channels:join',
  'channels:read',
  'chat:write',
  'files:read',
  'groups:history',
  'groups:read',
  'im:history',
  'im:read',
  'im:write',
  'reactions:read',
  'reactions:write',
  'team:read',
  'users:read'
]

// No mpim: a group DM never reaches a bot.
export const SLACK_BOT_EVENTS = [
  'app_mention',
  'message.channels',
  'message.groups',
  'message.im',
  'reaction_added'
]

export function slackAppUrls(origin: string, appKey: string) {
  return {
    events: `${origin}/v1/slack/events/${appKey}`,
    interactivity: `${origin}/v1/slack/interactivity/${appKey}`,
    redirect: `${origin}/v1/slack/oauth/callback`
  }
}

// Slack's caps: an app name of 35 characters, a bot user's display name of 80.
const cut = (text: string, max: number) =>
  Array.from(text.trim()).slice(0, max).join('') || 'Topo bot'

/**
 * Events are left out at creation: Slack checks the request URL with a challenge signed by the app's
 * signing secret, which only the creation answers. They are turned on by an update right after.
 */
export function slackAppManifest(
  botName: string,
  origin: string,
  appKey: string,
  withEvents: boolean
): Record<string, unknown> {
  const urls = slackAppUrls(origin, appKey)
  return {
    display_information: {
      name: cut(botName, 35),
      description: 'A Topo bot. Mention it or send it a message to ask it.'
    },
    features: {
      app_home: {
        home_tab_enabled: false,
        messages_tab_enabled: true,
        messages_tab_read_only_enabled: false
      },
      bot_user: { display_name: cut(botName, 80), always_online: true }
    },
    oauth_config: { redirect_urls: [urls.redirect], scopes: { bot: SLACK_BOT_SCOPES } },
    settings: {
      ...(withEvents
        ? { event_subscriptions: { request_url: urls.events, bot_events: SLACK_BOT_EVENTS } }
        : {}),
      interactivity: { is_enabled: true, request_url: urls.interactivity },
      org_deploy_enabled: false,
      socket_mode_enabled: false,
      token_rotation_enabled: false
    }
  }
}
