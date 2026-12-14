export const SLACK_API = 'https://slack.test/api'
export const SLACK_WEB = 'https://slack.test'
export const TEAM = 'T0TEAM'
export const OWNER = 'UOWNER'

export type FakeApp = {
  appId: string
  clientId: string
  clientSecret: string
  signingSecret: string
  manifest: Record<string, unknown>
  botUserId: string
  botToken?: string
  icon?: number
}

export type SlackCall = { method: string; params: Record<string, string>; token: string | null }
