import { ConnectorDeliverySchema } from '@topo-cloud/connector-contract'
import { expect } from 'vitest'
import { cloudFetch, CLOUD_ORIGIN } from './cloud-test-server'
import { ConnectorHost, testBot, setConnectorTestEnv } from './connector-host'
import { FakeSlack, PUBLIC_URL, SLACK_API, SLACK_WEB, TEAM } from './fake-slack'

/** The connector's env pointed at a fresh fake Slack, which then answers fetch. */
export function startFakeSlack(): FakeSlack {
  setConnectorTestEnv()
  process.env.TOPO_CLOUD_PUBLIC_URL = PUBLIC_URL
  process.env.SLACK_API_URL = SLACK_API
  process.env.SLACK_WEB_URL = SLACK_WEB
  delete process.env.TOPO_CLOUD_SLACK
  delete process.env.SLACK_CLIENT_ID
  delete process.env.SLACK_CLIENT_SECRET
  const slack = new FakeSlack()
  slack.install()
  return slack
}

export const BOT = testBot('bot-1', { name: 'Ops', members: ['UMEMBER'] })

/** A host whose bot has its own installed Slack app; the fake's app and the event channel. */
export async function installedBot(slack: FakeSlack, hello: Record<string, unknown> = {}) {
  const host = await ConnectorHost.signIn()
  await host.hello({ bots: [BOT], ...hello })
  expect(
    (
      await host.call('POST', '/v1/connector/slack/grants', {
        v: 1,
        refreshToken: slack.refreshToken()
      })
    ).json
  ).toEqual({ teamId: TEAM })
  const setUp = await host.call('POST', '/v1/connector/bots/bot-1/slack/apps', {
    v: 1,
    teamId: TEAM
  })
  expect(setUp.status).toBe(200)
  const appId = String(setUp.json.appId)
  const { code, state } = slack.approve(String(setUp.json.authorizeUrl))
  const callback = await cloudFetch(
    `${CLOUD_ORIGIN}/v1/slack/oauth/callback?code=${code}&state=${state}`
  )
  expect(callback.status).toBe(200)
  return { host, app: slack.app(appId), appId }
}

export async function pollDeliveries(host: ConnectorHost) {
  const polled = await host.poll()
  expect(polled.status).toBe(200)
  const deliveries = polled.json.deliveries as Record<string, unknown>[]
  for (const delivery of deliveries) {
    expect(ConnectorDeliverySchema.safeParse(delivery).success).toBe(true)
  }
  return deliveries
}
