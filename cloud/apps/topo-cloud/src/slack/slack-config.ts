// When the Slack connector is on, and what it seals its tokens with.
import { HttpError } from '../http/json-endpoint'
import { readCloudSecretKey } from '../webhooks/webhook-sealing-key'

/**
 * The key Slack tokens and secrets are sealed under (TOPO_CLOUD_SECRET_KEY). Slack is on only with
 * that key and TOPO_CLOUD_PUBLIC_URL (every app's event, interactivity and install URLs are built on
 * it), unless TOPO_CLOUD_SLACK=0 switches it off. Off, no Slack feature is listed and the Slack routes
 * answer 503 slack_unavailable.
 */
export function slackSealingKey(env: NodeJS.ProcessEnv = process.env): Buffer | null {
  return env.TOPO_CLOUD_SLACK === '0' || !env.TOPO_CLOUD_PUBLIC_URL?.trim()
    ? null
    : readCloudSecretKey(env)
}

export function requireSlackSealingKey(): Buffer {
  const key = slackSealingKey()
  if (!key) {
    throw new HttpError(503, 'slack_unavailable')
  }
  return key
}

/** The Sign in with Slack app (SLACK_CLIENT_ID / SLACK_CLIENT_SECRET); null leaves connect off. */
export function slackSignInApp(
  env: NodeJS.ProcessEnv = process.env
): { clientId: string; clientSecret: string } | null {
  const clientId = env.SLACK_CLIENT_ID?.trim()
  const clientSecret = env.SLACK_CLIENT_SECRET?.trim()
  return clientId && clientSecret && slackSealingKey(env) ? { clientId, clientSecret } : null
}

/** Slack's Web API origin; tests point it at a fake. */
export function slackApiBase(env: NodeJS.ProcessEnv = process.env): string {
  return (env.SLACK_API_URL?.trim() || 'https://slack.com/api').replace(/\/+$/, '')
}

/** Where people approve installs and sign in (slack.com); tests may point it elsewhere. */
export function slackWebBase(env: NodeJS.ProcessEnv = process.env): string {
  return (env.SLACK_WEB_URL?.trim() || 'https://slack.com').replace(/\/+$/, '')
}

// What a hello answer adds while Slack is on: a bot's own app in several workspaces, the shared verbs
// on the actions route, refs and people in rules, a rule's thread binding, and mentions on sends.
const SLACK_CLOUD_FEATURES = [
  'slack.teams',
  'actions',
  'refs',
  'triggers.people',
  'triggers.except',
  'triggers.inThread',
  'sends.mentioned'
]

export function slackCloudFeatures(env: NodeJS.ProcessEnv = process.env): string[] {
  return slackSealingKey(env) ? SLACK_CLOUD_FEATURES : []
}
