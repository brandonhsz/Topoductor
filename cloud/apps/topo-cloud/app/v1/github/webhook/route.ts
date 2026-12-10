import { githubAppConfig, githubOffResponse } from '../../../../src/github/github-app-config'
import { receiveGitHubWebhook } from '../../../../src/github/github-webhook-receiver'
import { jsonEndpoint } from '../../../../src/http/json-endpoint'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
// GitHub waits 10 s for an answer; reading a followed pull request's state stays inside it.
export const maxDuration = 30

/** The Topo GitHub app's webhooks. */
export const POST = jsonEndpoint(async (request) => {
  const config = githubAppConfig()
  return config ? receiveGitHubWebhook(config, request) : githubOffResponse()
})
