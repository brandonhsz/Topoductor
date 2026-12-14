import { githubAppConfig, githubOffResponse } from '../../../../../../src/github/github-app-config'
import { redeemGitHubConnect } from '../../../../../../src/github/github-connect'
import { jsonEndpoint } from '../../../../../../src/http/json-endpoint'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export const POST = jsonEndpoint(async (request) => {
  const config = githubAppConfig()
  return config ? redeemGitHubConnect(config, request) : githubOffResponse()
})
