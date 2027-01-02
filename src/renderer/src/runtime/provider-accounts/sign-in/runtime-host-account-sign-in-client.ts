import type {
  ClaudeRateLimitAccountsState,
  CodexRateLimitAccountsState
} from '#shared/agent-accounts/managed-account-types'
import type {
  HostAccountSignInProvider,
  HostAccountSignInStatus
} from '#shared/agent-accounts/host-account-sign-in-types'
import {
  HostAccountSignInRun,
  type HostAccountSignInTransport
} from '#shared/agent-accounts/host-account-sign-in-run'
import { hostAccountSignInFailureText } from './host-account-sign-in-failure-text'
import { isLostHostAnswer } from './host-sign-in-lost-answers'
import { HOST_ACCOUNT_REAUTH_RUNTIME_CAPABILITY } from '#shared/remote-runtime/protocol/account-runtime-capabilities'
import type { RuntimeClientTarget } from '#shared/remote-runtime/host-catalog/runtime-client-target'
import { runtimeEnvironmentCapabilityProof } from '../../rpc/compatibility/runtime-capability-proof'
import { callRuntimeRpc } from '../../rpc/calls/runtime-rpc-call'
import { captureRuntimeEnvironmentRequestRevision } from '../../rpc/environment-revisions/runtime-environment-revision'
import { createListenerSet } from '#shared/collections/listener-set'
import {
  CANCELLED_MESSAGE,
  HOST_SIGN_IN_ROUTE,
  PROVIDER_LABEL
} from './host-account-sign-in-routes'
import type { RpcMethodName } from '#shared/rpc-contract/rpc-params-catalog.generated'
import { translate } from '@/i18n/i18n'

type EnvironmentTarget = Extract<RuntimeClientTarget, { kind: 'environment' }>

const CALL_TIMEOUT_MS = 20_000
const NOT_ACTIVE = 'This sign-in is no longer active in this client.'
/** Per-provider host sign-in: checking → running. Register before await so Cancel persists until host names/acknowledges its flow. Pin original pairing so another machine never receives the code. */
type Attempt = {
  owner: EnvironmentTarget
  provider: HostAccountSignInProvider
  /** The saved account to re-authenticate; undefined adds a new one. */
  accountId: string | undefined
  /** Set once the capability check passes; Cancel before then ends the attempt here. */
  run: HostAccountSignInRun | null
  cancelRequested: boolean
  /** The run a second Add joins; set right after the attempt is registered. */
  done: Promise<HostAccountSignInStatus> | null
}

const attempts = new Map<string, Attempt>()
const listeners = createListenerSet()

const keyOf = (owner: EnvironmentTarget, provider: HostAccountSignInProvider): string =>
  `${owner.environmentId}\u0000${provider}`

function transportFor(
  owner: EnvironmentTarget,
  provider: HostAccountSignInProvider,
  pairingRevision: number | undefined,
  pinnedRuntimeId: string | undefined
): HostAccountSignInTransport {
  const call = (
    method: RpcMethodName,
    params: unknown,
    timeoutMs = CALL_TIMEOUT_MS,
    expectedEnvironmentRuntimeId?: string
  ): Promise<HostAccountSignInStatus> =>
    callRuntimeRpc<HostAccountSignInStatus>(owner, method, params, {
      timeoutMs,
      expectedEnvironmentPairingRevision: pairingRevision,
      expectedEnvironmentRuntimeId
    })
  const methods = HOST_SIGN_IN_ROUTE[provider].methods
  return {
    // Why pinned: a replacement runtime may predate re-auth and would add a second account.
    start: (params) => call(methods.start, params, CALL_TIMEOUT_MS, pinnedRuntimeId),
    wait: (params, timeoutMs) => call(methods.wait, params, timeoutMs),
    submitCode: (params) =>
      methods.submitCode
        ? call(methods.submitCode, params)
        : Promise.reject(new Error(`${PROVIDER_LABEL[provider]} sign-in takes no code.`)),
    cancel: (params) => call(methods.cancel, params),
    isLostAnswer: isLostHostAnswer,
    failureText: hostAccountSignInFailureText,
    cancelledText: CANCELLED_MESSAGE[provider]
  }
}

async function follow(attempt: Attempt): Promise<HostAccountSignInStatus> {
  const pairingRevision = captureRuntimeEnvironmentRequestRevision(attempt.owner.environmentId)
  const route = HOST_SIGN_IN_ROUTE[attempt.provider]
  const proof = await runtimeEnvironmentCapabilityProof(
    attempt.owner.environmentId,
    attempt.accountId ? HOST_ACCOUNT_REAUTH_RUNTIME_CAPABILITY : route.capability
  )
  if (!proof.supported) {
    throw new Error(
      attempt.accountId
        ? translate(
            'accounts.hostSignIn.errors.reauthUnsupported',
            'This server runs an older Topo that cannot re-authenticate accounts from here. Update Topo on that server, or remove the account and add it again.'
          )
        : route.outdated
    )
  }
  if (attempt.cancelRequested) {
    throw new Error(CANCELLED_MESSAGE[attempt.provider])
  }
  const run = new HostAccountSignInRun(
    attempt.provider,
    attempt.accountId,
    transportFor(
      attempt.owner,
      attempt.provider,
      pairingRevision,
      attempt.accountId ? proof.runtimeId : undefined
    ),
    listeners.notify
  )
  attempt.run = run
  return run.run()
}

/** Starts a sign-in on `owner`, or joins the same one this client already runs there. */
function runHostAccountSignIn(
  owner: EnvironmentTarget,
  provider: HostAccountSignInProvider,
  accountId: string | undefined
): Promise<HostAccountSignInStatus> {
  const key = keyOf(owner, provider)
  const running = attempts.get(key)
  if (running && running.accountId !== accountId) {
    return Promise.reject(
      new Error('Another sign-in is already running on this server. Finish or cancel it first.')
    )
  }
  if (running?.done) {
    return running.done
  }
  // One Add/Cancel per provider requires exactly one active server flow, even after Settings switches servers.
  if (runningHostAccountSignInOwner(provider)) {
    return Promise.reject(
      new Error(
        `A ${PROVIDER_LABEL[provider]} sign-in is still running on another server. Cancel or finish it there first.`
      )
    )
  }
  const attempt: Attempt = {
    owner,
    provider,
    accountId,
    run: null,
    cancelRequested: false,
    done: null
  }
  attempts.set(key, attempt)
  const done = follow(attempt)
    .catch((error: unknown) => {
      // Why: after a Cancel, whatever ended the attempt is what the person asked for.
      if (attempt.cancelRequested && attempt.run?.status?.phase !== 'signedIn') {
        throw new Error(CANCELLED_MESSAGE[provider])
      }
      throw error
    })
    .finally(() => {
      attempts.delete(key)
      listeners.notify()
    })
  attempt.done = done
  return done
}

/** The one server this client is signing `provider` in on, wherever Settings now points. */
function runningHostAccountSignInOwner(
  provider: HostAccountSignInProvider
): EnvironmentTarget | null {
  for (const attempt of attempts.values()) {
    if (attempt.provider === provider) {
      return attempt.owner
    }
  }
  return null
}

/** Whether this client runs a sign-in for `provider` on `owner`, answered by the host yet or not. */
export function hasHostAccountSignIn(
  owner: RuntimeClientTarget,
  provider: HostAccountSignInProvider
): boolean {
  return owner.kind === 'environment' && attempts.has(keyOf(owner, provider))
}

export const subscribeHostAccountSignIns = listeners.subscribe

export function readHostAccountSignIn(
  owner: RuntimeClientTarget,
  provider: HostAccountSignInProvider
): HostAccountSignInStatus | null {
  return owner.kind === 'environment'
    ? (attempts.get(keyOf(owner, provider))?.run?.status ?? null)
    : null
}

/** Adds a Claude account on `owner`, or re-authenticates `accountId`: its login runs there, and this client relays the code. */
export async function signInClaudeAccountOnHost(
  owner: EnvironmentTarget,
  accountId?: string
): Promise<ClaudeRateLimitAccountsState> {
  const status = await runHostAccountSignIn(owner, 'claude', accountId)
  if (!status.claude) {
    throw new Error('Claude signed in, but the server sent no account list.')
  }
  return status.claude
}

/** Adds a Codex account on `owner`, or re-authenticates `accountId`, through codex's device code opened on this device. */
export async function signInCodexAccountOnHost(
  owner: EnvironmentTarget,
  accountId?: string
): Promise<CodexRateLimitAccountsState> {
  const status = await runHostAccountSignIn(owner, 'codex', accountId)
  if (!status.codex) {
    throw new Error('Codex signed in, but the server sent no account list.')
  }
  return status.codex
}

/** Signs `owner`'s own gh in to github.com through a device code opened on this device. */
export async function signInGitHubOnHost(owner: EnvironmentTarget): Promise<string | null> {
  const status = await runHostAccountSignIn(owner, 'github', undefined)
  return status.github?.login ?? null
}

export async function submitHostAccountSignInCode(
  owner: RuntimeClientTarget,
  provider: HostAccountSignInProvider,
  code: string
): Promise<void> {
  const attempt = owner.kind === 'environment' ? attempts.get(keyOf(owner, provider)) : undefined
  if (!attempt?.run || attempt.cancelRequested) {
    throw new Error(NOT_ACTIVE)
  }
  await attempt.run.submitCode(code)
}

/**
 * Asks to stop the sign-in. Resolves false when there is none; rejects when the host could not be
 * told yet, though the run keeps asking until it can.
 */
export async function cancelHostAccountSignIn(
  owner: RuntimeClientTarget,
  provider: HostAccountSignInProvider
): Promise<boolean> {
  const attempt = owner.kind === 'environment' ? attempts.get(keyOf(owner, provider)) : undefined
  if (!attempt) {
    return false
  }
  attempt.cancelRequested = true
  listeners.notify()
  await attempt.run?.cancel()
  return true
}
