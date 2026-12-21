import { z } from 'zod'
import { requireDesktopCaller } from '../auth/access-token-auth'
import { readJsonBody } from '../http/json-endpoint'
import { requireWebUser } from '../web-sessions/web-session-routes'
import {
  deleteWebPushSubscriptionByEndpoint,
  deleteWebPushSubscriptionsById,
  listWebPushSubscriptions,
  saveWebPushSubscription,
  WEB_PUSH_SUBSCRIPTIONS_PER_USER
} from './web-push-subscription-store'

// Hosts post to these endpoints through the push gateway, so only real browser push services pass.
const PUSH_SERVICE_HOSTS = [
  /(^|\.)push\.apple\.com$/,
  /^fcm\.googleapis\.com$/,
  /(^|\.)push\.services\.mozilla\.com$/,
  /(^|\.)notify\.windows\.com$/
]

function isPushServiceEndpoint(value: string): boolean {
  try {
    const url = new URL(value)
    return (
      url.protocol === 'https:' &&
      url.port === '' &&
      PUSH_SERVICE_HOSTS.some((host) => host.test(url.hostname))
    )
  } catch {
    return false
  }
}

const ENDPOINT = z.string().max(2048).refine(isPushServiceEndpoint)
const KEY = z.string().regex(/^[A-Za-z0-9_-]{1,256}={0,2}$/)
const SUBSCRIPTION_ID = z.string().min(1).max(64)

const SaveBody = z.object({
  endpoint: ENDPOINT,
  keys: z.object({ p256dh: KEY, auth: KEY }),
  label: z.string().trim().max(120).optional()
})

/** GET /web/push/subscriptions: this account's subscribed browsers, without their keys. */
export async function listBrowserWebPush(request: Request) {
  const user = await requireWebUser(request, false)
  const subscriptions = await listWebPushSubscriptions(user.id)
  return {
    subscriptions: subscriptions.map(({ id, endpoint, label, updatedAt }) => ({
      id,
      endpoint,
      label,
      updatedAt
    }))
  }
}

/** POST /web/push/subscriptions. */
export async function saveBrowserWebPush(request: Request) {
  const user = await requireWebUser(request, true)
  const body = await readJsonBody(request, SaveBody)
  const id = await saveWebPushSubscription(user.id, {
    endpoint: body.endpoint,
    keys: body.keys,
    label: body.label || 'Browser'
  })
  return { id }
}

const RemoveBody = z.object({ endpoint: z.string().max(2048) })

/** POST /web/push/subscriptions/remove. */
export async function removeBrowserWebPush(request: Request) {
  const user = await requireWebUser(request, true)
  const body = await readJsonBody(request, RemoveBody)
  await deleteWebPushSubscriptionByEndpoint(user.id, body.endpoint)
  return { ok: true }
}

/** GET /v1/push/web-subscriptions: what every host signed into this account pushes to. */
export async function listHostWebPush(request: Request) {
  const caller = await requireDesktopCaller(request)
  const subscriptions = await listWebPushSubscriptions(caller.userId)
  return {
    v: 1,
    subscriptions: subscriptions.map(({ id, endpoint, keys }) => ({ id, endpoint, keys }))
  }
}

const DeadBody = z.object({
  v: z.literal(1),
  ids: z.array(SUBSCRIPTION_ID).max(WEB_PUSH_SUBSCRIPTIONS_PER_USER)
})

/** POST /v1/push/web-subscriptions/dead: the push service retired these, so no host retries them. */
export async function retireHostWebPush(request: Request) {
  const caller = await requireDesktopCaller(request)
  const body = await readJsonBody(request, DeadBody)
  await deleteWebPushSubscriptionsById(caller.userId, body.ids)
  return { ok: true }
}
