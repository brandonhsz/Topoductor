import { putGitHubDefaultBot } from '../../../../../src/github/github-account-routes'
import { githubAppConfig, githubOffResponse } from '../../../../../src/github/github-app-config'
import { jsonEndpoint } from '../../../../../src/http/json-endpoint'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export const PUT = jsonEndpoint(async (request) =>
  githubAppConfig() ? putGitHubDefaultBot(request) : githubOffResponse()
)
