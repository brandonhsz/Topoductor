import { githubAppConfig, githubOffResponse } from '../../../../src/github/github-app-config'
import { gitHubCallback } from '../../../../src/github/github-connect-callback'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** GitHub's sign-in and install come back here (the app's Callback URL). */
export async function GET(request: Request): Promise<Response> {
  const config = githubAppConfig()
  return config ? gitHubCallback(config, request) : githubOffResponse()
}
