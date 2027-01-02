import { errorMessage } from '#shared/errors/error-message'
import {
  TopodPreflightUnansweredError,
  preflightInstalledTopod
} from '../install/launch/topod-remote-preflight'
import { asQuotedError } from './topod-quoted-error'

type TopodCandidatePreflightFailure = {
  // Only loader/ABI preflight failures mark a host unavailable; other failures and unanswered checks retry next connect.
  code: 'topod_candidate_preflight_failed' | 'topod_candidate_preflight_unanswered'
  failure: string
  quotedError?: Error
}

/** Preflight before any stop; asked to, the candidate also names the daemon generations under the served data root. */
export async function preflightTopodCandidate(
  options: Omit<Parameters<typeof preflightInstalledTopod>[0], 'probeDaemonsUnder'> & {
    userDataDir: string
  },
  probeDaemons: boolean
): Promise<
  { hostDaemonProtocols: readonly number[] | undefined } | TopodCandidatePreflightFailure
> {
  try {
    const answer = await preflightInstalledTopod({
      ...options,
      ...(probeDaemons ? { probeDaemonsUnder: options.userDataDir } : {})
    })
    return { hostDaemonProtocols: answer.liveDaemonProtocols ?? undefined }
  } catch (error) {
    options.signal?.throwIfAborted()
    return {
      code:
        error instanceof TopodPreflightUnansweredError
          ? 'topod_candidate_preflight_unanswered'
          : 'topod_candidate_preflight_failed',
      failure: `Candidate profile preflight failed; the incumbent was not stopped: ${errorMessage(error)}`,
      ...asQuotedError(error)
    }
  }
}
