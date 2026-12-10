import { z } from 'zod'
import {
  clearLoginFailures,
  isLoginThrottled,
  loginAttemptKey,
  recordLoginFailure
} from '../accounts/login-rate-limit'
import { personalOrgId } from '../accounts/organizations'
import { burnPasswordCheck, verifyPassword } from '../accounts/password-hashing'
import {
  createUserAccount,
  EmailTakenError,
  findUserByEmail,
  MAX_PASSWORD_LENGTH,
  MIN_PASSWORD_LENGTH,
  type UserAccount
} from '../accounts/user-accounts'
import { issueAuthorizationCode } from '../auth/authorization-codes'
import { authorizeRedirect, checkAuthorizeRequest } from '../auth/authorize-request'
import { SERVER_SIGN_IN_CODE_PAGE_PATH } from '../auth/desktop-clients'
import { revokeAllDesktopSessions } from '../auth/desktop-sessions'
import { pageUrl, redirectTo } from '../http/page-redirects'
import { clientIp, publicOrigin } from '../http/public-origin'
import {
  decideServerSignInRequest,
  normalizeUserCode,
  SERVER_SIGN_IN_APPROVAL_PATH
} from '../server-sign-in/server-sign-in-requests'
import {
  createWebSession,
  readCookie,
  resolveWebSession,
  revokeAllWebSessions,
  revokeWebSession,
  WEB_SESSION_COOKIE,
  webSessionCookie
} from './web-sessions'

/** Forms post only from this site; Lax cookies already stay home, this refuses the rest. */
export function isSameOriginPost(request: Request): boolean {
  const origin = request.headers.get('origin')
  // Browsers send `Origin: null` under privacy referrer policies; Sec-Fetch-Site still tells.
  if (origin && origin !== 'null') {
    return origin === publicOrigin(request)
  }
  const site = request.headers.get('sec-fetch-site')
  return origin === 'null' ? site === 'same-origin' : site !== 'cross-site'
}

/** Only a path on this site, never `//elsewhere`. */
function safeNextPath(value: string | undefined): string | undefined {
  return value && value.startsWith('/') && !value.startsWith('//') && !value.includes('\\')
    ? value
    : undefined
}

async function readForm(request: Request): Promise<Record<string, string>> {
  const form = await request.formData()
  const fields: Record<string, string> = {}
  for (const [key, value] of form.entries()) {
    if (typeof value === 'string' && value.length <= 4096) {
      fields[key] = value
    }
  }
  return fields
}

function forbidden(): Response {
  return new Response('Forbidden', { status: 403 })
}

/** Where a fresh sign-in lands: back to the desktop with a code, or to the page it came from. */
async function continueAfterSignIn(
  request: Request,
  user: UserAccount,
  fields: Record<string, string>,
  cookie?: string
): Promise<Response> {
  const origin = publicOrigin(request)
  if (!fields.authorize) {
    return redirectTo(new URL(safeNextPath(fields.next) ?? '/account', origin).toString(), cookie)
  }
  const check = checkAuthorizeRequest(new URLSearchParams(fields.authorize), origin)
  if (check.kind === 'unsafe') {
    return redirectTo(pageUrl(request, '/account', { error: check.reason }), cookie)
  }
  if (check.kind === 'invalid') {
    return redirectTo(
      authorizeRedirect(check.redirectUri, { error: 'invalid_request' }, check.state),
      cookie
    )
  }
  const authorize = check.request
  const code = await issueAuthorizationCode(
    {
      userId: user.id,
      orgId: await personalOrgId(user.id),
      clientId: authorize.client_id,
      redirectUri: authorize.redirect_uri,
      codeChallenge: authorize.code_challenge,
      nonce: authorize.nonce,
      state: authorize.state,
      localProfileId: authorize.local_profile_id,
      scope: authorize.scope,
      machineLabel: authorize.machine_label,
      machinePlatform: authorize.machine_platform
    },
    { pasted: authorize.redirect_uri === `${origin}${SERVER_SIGN_IN_CODE_PAGE_PATH}` }
  )
  return redirectTo(authorizeRedirect(authorize.redirect_uri, { code }, authorize.state), cookie)
}

async function startWebSession(request: Request, user: UserAccount): Promise<string> {
  const { token, expiresAt } = await createWebSession(user.id)
  return webSessionCookie(request, token, expiresAt)
}

export async function signInFromForm(request: Request): Promise<Response> {
  if (!isSameOriginPost(request)) {
    return forbidden()
  }
  const fields = await readForm(request)
  const email = (fields.email ?? '').trim().toLowerCase()
  const back = (error: string) =>
    redirectTo(
      pageUrl(request, '/sign-in', {
        error,
        email,
        authorize: fields.authorize,
        next: safeNextPath(fields.next)
      })
    )
  const password = fields.password ?? ''
  if (!email || !password || password.length > MAX_PASSWORD_LENGTH) {
    return back('invalid_credentials')
  }
  const attemptKey = loginAttemptKey('sign-in', email, clientIp(request))
  if (await isLoginThrottled(attemptKey)) {
    return back('throttled')
  }
  const user = await findUserByEmail(email)
  const valid = user ? await verifyPassword(password, user.passwordHash) : false
  if (!user) {
    await burnPasswordCheck(password)
  }
  if (!user || !valid) {
    await recordLoginFailure(attemptKey)
    return back('invalid_credentials')
  }
  await clearLoginFailures(attemptKey)
  return continueAfterSignIn(request, user, fields, await startWebSession(request, user))
}

const SignUpFields = z.object({
  email: z.email().max(320),
  password: z.string().min(MIN_PASSWORD_LENGTH).max(MAX_PASSWORD_LENGTH),
  displayName: z.string().trim().max(100).optional()
})

export async function signUpFromForm(request: Request): Promise<Response> {
  if (!isSameOriginPost(request)) {
    return forbidden()
  }
  const fields = await readForm(request)
  const email = (fields.email ?? '').trim().toLowerCase()
  const back = (error: string) =>
    redirectTo(
      pageUrl(request, '/sign-up', {
        error,
        email,
        displayName: fields.displayName,
        authorize: fields.authorize,
        next: safeNextPath(fields.next)
      })
    )
  const attemptKey = loginAttemptKey('sign-up', '', clientIp(request))
  if (await isLoginThrottled(attemptKey)) {
    return back('throttled')
  }
  const parsed = SignUpFields.safeParse({ ...fields, email })
  if (!parsed.success) {
    const field = parsed.error.issues[0]?.path[0]
    return back(field === 'password' ? 'weak_password' : 'invalid_email')
  }
  // Every sign-up counts, so one address can't mint accounts in bulk.
  await recordLoginFailure(attemptKey)
  let user: UserAccount
  try {
    user = await createUserAccount(parsed.data)
  } catch (error) {
    if (error instanceof EmailTakenError) {
      return back('email_taken')
    }
    throw error
  }
  return continueAfterSignIn(request, user, fields, await startWebSession(request, user))
}

export async function signOutFromForm(request: Request): Promise<Response> {
  if (!isSameOriginPost(request)) {
    return forbidden()
  }
  const token = readCookie(request, WEB_SESSION_COOKIE)
  if (token) {
    await revokeWebSession(token)
  }
  return redirectTo(pageUrl(request, '/sign-in', {}), webSessionCookie(request, null))
}

export async function signOutEverywhereFromForm(request: Request): Promise<Response> {
  if (!isSameOriginPost(request)) {
    return forbidden()
  }
  const user = await resolveWebSession(readCookie(request, WEB_SESSION_COOKIE))
  if (user) {
    await revokeAllDesktopSessions(user.id)
    await revokeAllWebSessions(user.id)
  }
  return redirectTo(
    pageUrl(request, '/sign-in', { notice: 'signed_out_everywhere' }),
    webSessionCookie(request, null)
  )
}

/** The consent page's answer for a browser that is already signed in. */
export async function answerAuthorizeFromForm(request: Request): Promise<Response> {
  if (!isSameOriginPost(request)) {
    return forbidden()
  }
  const fields = await readForm(request)
  const check = checkAuthorizeRequest(
    new URLSearchParams(fields.authorize ?? ''),
    publicOrigin(request)
  )
  if (check.kind === 'unsafe') {
    return redirectTo(pageUrl(request, '/account', { error: check.reason }))
  }
  if (fields.decision !== 'approve') {
    const state = check.kind === 'valid' ? check.request.state : check.state
    const redirectUri = check.kind === 'valid' ? check.request.redirect_uri : check.redirectUri
    return redirectTo(authorizeRedirect(redirectUri, { error: 'access_denied' }, state))
  }
  const user = await resolveWebSession(readCookie(request, WEB_SESSION_COOKIE))
  if (!user) {
    return redirectTo(pageUrl(request, '/sign-in', { authorize: fields.authorize }))
  }
  return continueAfterSignIn(request, user, fields)
}

export async function answerServerSignInFromForm(request: Request): Promise<Response> {
  if (!isSameOriginPost(request)) {
    return forbidden()
  }
  const fields = await readForm(request)
  const userCode = normalizeUserCode(fields.user_code ?? '')
  const approvalPage = (params: Record<string, string | undefined>) =>
    pageUrl(request, SERVER_SIGN_IN_APPROVAL_PATH, { user_code: userCode ?? undefined, ...params })
  const user = await resolveWebSession(readCookie(request, WEB_SESSION_COOKIE))
  if (!user) {
    return redirectTo(
      pageUrl(request, '/sign-in', { next: approvalPage({}).replace(publicOrigin(request), '') })
    )
  }
  if (!userCode) {
    return redirectTo(approvalPage({ result: 'not_found' }))
  }
  const approve = fields.decision === 'approve'
  const decided = await decideServerSignInRequest({
    userCode,
    userId: user.id,
    orgId: await personalOrgId(user.id),
    approve
  })
  return redirectTo(
    approvalPage({ result: decided ? (approve ? 'approved' : 'denied') : 'not_found' })
  )
}
