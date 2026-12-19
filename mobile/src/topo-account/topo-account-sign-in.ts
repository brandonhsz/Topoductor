// Signing the phone in to Topo the way a headless host does: Topo Cloud shows a code on its own page,
// the user approves it in a browser, and the phone redeems the approval with its PKCE verifier.
import { sha256 } from '@noble/hashes/sha256'
import { encodeBase64Bytes } from '../transport/encryption/base64-byte-codec'
import {
  exchangeTopoAccountCode,
  postTopoAccountJson,
  TOPO_ACCOUNT_LOCAL_PROFILE_ID,
  type TopoAccountHttp,
  type TopoAccountSession
} from './topo-account-cloud-calls'

export const TOPO_MOBILE_CLIENT_ID = 'topo-mobile'
const SCOPE = 'openid profile email offline_access'
const USER_CODE_PATTERN = /^[A-Z0-9]{4}-[A-Z0-9]{4}$/

export type TopoAccountMachinePlatform = 'ios' | 'android'

export type TopoAccountSignInDeps = TopoAccountHttp & {
  randomBytes: (length: number) => Uint8Array
  sleep: (ms: number, signal: AbortSignal) => Promise<void>
  now: () => number
}

export type TopoAccountSignInCode = { userCode: string; verificationUrl: string }

export type TopoAccountSignInOutcome =
  | { status: 'signed-in'; session: TopoAccountSession }
  | { status: 'denied' | 'expired' }

export function base64UrlBytes(bytes: Uint8Array): string {
  return encodeBase64Bytes(bytes).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '')
}

/** The verifier stays on the phone; the challenge, nonce and state go to Topo Cloud. */
export function createTopoAccountPkce(randomBytes: (length: number) => Uint8Array) {
  const codeVerifier = base64UrlBytes(randomBytes(32))
  return {
    codeVerifier,
    codeChallenge: base64UrlBytes(sha256(new TextEncoder().encode(codeVerifier))),
    nonce: base64UrlBytes(randomBytes(32)),
    state: base64UrlBytes(randomBytes(32))
  }
}

// React Native's AbortSignal has no throwIfAborted.
function throwIfAborted(signal: AbortSignal): void {
  if (signal.aborted) {
    const error = new Error('Sign-in cancelled.')
    error.name = 'AbortError'
    throw error
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function parseRequest(json: unknown) {
  const record = isRecord(json) ? json : {}
  const { requestId, claimToken, userCode, verificationUrl, intervalSeconds, expiresInSeconds } =
    record
  if (
    typeof requestId !== 'string' ||
    typeof claimToken !== 'string' ||
    typeof userCode !== 'string' ||
    !USER_CODE_PATTERN.test(userCode) ||
    typeof verificationUrl !== 'string' ||
    !/^https?:\/\//.test(verificationUrl) ||
    typeof intervalSeconds !== 'number' ||
    typeof expiresInSeconds !== 'number'
  ) {
    throw new Error('Topo Cloud sent a sign-in request the app cannot read.')
  }
  return { requestId, claimToken, userCode, verificationUrl, intervalSeconds, expiresInSeconds }
}

type PollAnswer =
  | { status: 'pending' | 'denied' | 'expired' }
  | { status: 'slow_down'; intervalSeconds?: number }
  | { status: 'approved'; code: string; redirectUri: string }

function parsePoll(json: unknown): PollAnswer | null {
  if (!isRecord(json)) {
    return null
  }
  if (json.status === 'approved') {
    return typeof json.code === 'string' && typeof json.redirectUri === 'string'
      ? { status: 'approved', code: json.code, redirectUri: json.redirectUri }
      : null
  }
  if (json.status === 'slow_down') {
    return typeof json.intervalSeconds === 'number' && json.intervalSeconds > 0
      ? { status: 'slow_down', intervalSeconds: json.intervalSeconds }
      : { status: 'slow_down' }
  }
  return json.status === 'pending' || json.status === 'denied' || json.status === 'expired'
    ? { status: json.status }
    : null
}

/** Shows `onCode` once Topo Cloud has a code for the user, then waits for their answer. */
export async function signInToTopoAccount(
  deps: TopoAccountSignInDeps,
  args: {
    machineId: string
    machineLabel: string
    machinePlatform: TopoAccountMachinePlatform
    signal: AbortSignal
    onCode: (code: TopoAccountSignInCode) => void
  }
): Promise<TopoAccountSignInOutcome> {
  const pkce = createTopoAccountPkce(deps.randomBytes)
  const started = await postTopoAccountJson(
    deps,
    'v1/server-sign-in/requests',
    {
      clientId: TOPO_MOBILE_CLIENT_ID,
      codeChallenge: pkce.codeChallenge,
      codeChallengeMethod: 'S256',
      state: pkce.state,
      nonce: pkce.nonce,
      scope: SCOPE,
      machineLabel: args.machineLabel.slice(0, 256) || 'Topo Mobile',
      machinePlatform: args.machinePlatform,
      localProfileId: TOPO_ACCOUNT_LOCAL_PROFILE_ID
    },
    { signal: args.signal }
  )
  if (started.status !== 200 && started.status !== 201) {
    throw new Error(`Topo Cloud didn't start the sign-in (${started.status}).`)
  }
  const request = parseRequest(started.json)
  const claim = { requestId: request.requestId, claimToken: request.claimToken }
  const expiresAt = deps.now() + request.expiresInSeconds * 1000
  args.onCode({ userCode: request.userCode, verificationUrl: request.verificationUrl })

  let intervalMs = request.intervalSeconds * 1000
  try {
    while (deps.now() < expiresAt) {
      await deps.sleep(intervalMs, args.signal)
      throwIfAborted(args.signal)
      const polled = await postTopoAccountJson(deps, 'v1/server-sign-in/requests/poll', claim, {
        signal: args.signal
      }).catch((error: unknown) => {
        throwIfAborted(args.signal)
        // No network for one poll is worth waiting out until the request expires.
        console.warn('[topo-account] sign-in poll failed', error)
        return null
      })
      if (!polled || polled.status >= 500) {
        continue
      }
      const answer = polled.status === 200 ? parsePoll(polled.json) : null
      if (!answer) {
        throw new Error(`Topo Cloud answered ${polled.status} while waiting for approval.`)
      }
      if (answer.status === 'denied' || answer.status === 'expired') {
        return { status: answer.status }
      }
      if (answer.status === 'slow_down') {
        intervalMs = answer.intervalSeconds ? answer.intervalSeconds * 1000 : intervalMs + 5_000
        continue
      }
      if (answer.status === 'approved') {
        const session = await exchangeTopoAccountCode(
          deps,
          {
            code: answer.code,
            codeVerifier: pkce.codeVerifier,
            nonce: pkce.nonce,
            redirectUri: answer.redirectUri,
            state: pkce.state,
            machineId: args.machineId
          },
          args.signal
        )
        return { status: 'signed-in', session }
      }
    }
    return { status: 'expired' }
  } catch (error) {
    if (args.signal.aborted) {
      // So Topo Cloud's page says the request is over instead of waiting out its expiry.
      void postTopoAccountJson(deps, 'v1/server-sign-in/requests/close', claim).catch(() => {})
    }
    throw error
  }
}
