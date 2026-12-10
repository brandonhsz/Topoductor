import { pageUrl, redirectTo } from '../http/page-redirects'
import { publicOrigin } from '../http/public-origin'
import { readCookie, resolveWebSession, WEB_SESSION_COOKIE } from '../web/web-sessions'
import { authorizeRedirect, authorizeRequestQuery, checkAuthorizeRequest } from './authorize-request'

/** GET /v1/desktop/auth/authorize: sends the browser to sign in, or to confirm a signed-in account. */
export async function beginAuthorize(request: Request): Promise<Response> {
  const check = checkAuthorizeRequest(new URL(request.url).searchParams, publicOrigin(request))
  if (check.kind === 'unsafe') {
    return redirectTo(pageUrl(request, '/sign-in', { error: check.reason }))
  }
  if (check.kind === 'invalid') {
    return redirectTo(authorizeRedirect(check.redirectUri, { error: 'invalid_request' }, check.state))
  }
  const authorize = authorizeRequestQuery(check.request)
  const user = await resolveWebSession(readCookie(request, WEB_SESSION_COOKIE))
  return redirectTo(pageUrl(request, user ? '/authorize' : '/sign-in', { authorize }))
}
