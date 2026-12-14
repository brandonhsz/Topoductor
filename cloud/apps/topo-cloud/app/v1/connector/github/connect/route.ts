import { githubAppConfig, githubOffResponse } from '../../../../../src/github/github-app-config'
import { startGitHubConnect } from '../../../../../src/github/github-connect'
import { jsonEndpoint } from '../../../../../src/http/json-endpoint'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export const POST = jsonEndpoint(async (request) => {
  const config = githubAppConfig()
  return config ? startGitHubConnect(config, request) : githubOffResponse()
})
