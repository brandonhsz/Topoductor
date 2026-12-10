import { readCloudSecretKey } from '../webhooks/webhook-sealing-key'

/** The Topo GitHub app the owner registered (docs/github-app-setup.md), and where GitHub lives. */
export type GitHubAppConfig = {
  appId: string
  slug: string
  clientId: string
  clientSecret: string
  privateKey: string
  webhookSecret: string
  /** Seals linked users' tokens (TOPO_CLOUD_SECRET_KEY). */
  sealingKey: Buffer
  apiUrl: string
  webUrl: string
  /** What people write to ask a bot, lowercase without the @: the desktop shows `@topo-bots`. */
  mentions: string[]
}

// The desktop's GITHUB_BOT_MENTION (src/shared/connector-bot-github-contract.ts).
const DESKTOP_MENTION = 'topo-bots'

// A PEM pasted into one env line keeps its newlines as \n; base64 of the whole file works too.
function readPrivateKey(raw: string): string {
  const text = raw.includes('-----BEGIN') ? raw : Buffer.from(raw, 'base64').toString('utf8')
  return text.replace(/\\n/g, '\n').trim()
}

const trimmed = (value: string | undefined) => value?.trim() || null

/**
 * Null while any of the app's settings or TOPO_CLOUD_SECRET_KEY is missing: then every GitHub route
 * answers a bare 404, which the desktop reads as "GitHub is off", and hello answers list nothing of it.
 */
export function githubAppConfig(env: NodeJS.ProcessEnv = process.env): GitHubAppConfig | null {
  const appId = trimmed(env.GITHUB_APP_ID)
  const slug = trimmed(env.GITHUB_APP_SLUG)
  const clientId = trimmed(env.GITHUB_APP_CLIENT_ID)
  const clientSecret = trimmed(env.GITHUB_APP_CLIENT_SECRET)
  const privateKey = trimmed(env.GITHUB_APP_PRIVATE_KEY)
  const webhookSecret = trimmed(env.GITHUB_APP_WEBHOOK_SECRET)
  const sealingKey = readCloudSecretKey(env)
  if (
    !appId ||
    !slug ||
    !clientId ||
    !clientSecret ||
    !privateKey ||
    !webhookSecret ||
    !sealingKey ||
    env.TOPO_CLOUD_GITHUB === '0'
  ) {
    return null
  }
  const extraMention = trimmed(env.TOPO_GITHUB_MENTION)?.replace(/^@/, '').toLowerCase()
  return {
    appId,
    slug,
    clientId,
    clientSecret,
    privateKey: readPrivateKey(privateKey),
    webhookSecret,
    sealingKey,
    apiUrl: (trimmed(env.GITHUB_API_URL) ?? 'https://api.github.com').replace(/\/+$/, ''),
    webUrl: (trimmed(env.GITHUB_WEB_URL) ?? 'https://github.com').replace(/\/+$/, ''),
    mentions: [
      ...new Set([DESKTOP_MENTION, slug.toLowerCase(), ...(extraMention ? [extraMention] : [])])
    ]
  }
}

/** The app's own bot user on GitHub, whose comments and events never ask or start a bot. */
export const appBotLogin = (config: GitHubAppConfig) => `${config.slug}[bot]`

/** A bare 404, as a cloud without GitHub's routes answers: the desktop's BOT_GITHUB_OFF. */
export function githubOffResponse(): Response {
  return new Response(null, { status: 404, headers: { 'cache-control': 'no-store' } })
}
