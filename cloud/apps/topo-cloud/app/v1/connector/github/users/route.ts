import { findGitHubUsers } from '../../../../../src/github/github-account-routes'
import { githubAppConfig, githubOffResponse } from '../../../../../src/github/github-app-config'
import { jsonEndpoint } from '../../../../../src/http/json-endpoint'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export const GET = jsonEndpoint(async (request) => {
  const config = githubAppConfig()
  return config ? findGitHubUsers(config, request) : githubOffResponse()
})
