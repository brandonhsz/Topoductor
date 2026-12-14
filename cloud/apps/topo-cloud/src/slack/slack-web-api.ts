// One Slack Web API call: form-encoded, the token as a bearer, `ok` checked.
import { HttpError } from '../http/json-endpoint'
import { slackApiBase } from './slack-config'

export type SlackAnswer = { ok: true } & Record<string, unknown>

/** Slack answered `ok: false`; `error` is its code (invalid_auth, channel_not_found, …). */
export class SlackApiError extends Error {
  constructor(
    readonly method: string,
    readonly error: string,
    readonly detail: unknown = undefined
  ) {
    super(`${method}: ${error}`)
  }
}

const SLACK_TIMEOUT_MS = 10_000

type Params = Record<string, string | number | boolean | undefined | null | object>

function formBody(params: Params): URLSearchParams {
  const form = new URLSearchParams()
  for (const [name, value] of Object.entries(params)) {
    if (value === undefined || value === null) {
      continue
    }
    form.set(name, typeof value === 'object' ? JSON.stringify(value) : String(value))
  }
  return form
}

/**
 * Calls `method`. Slack unreachable, rate limited or failing becomes 503 slack_unavailable (with
 * Retry-After when Slack gave one); `ok: false` throws SlackApiError for the caller to map.
 */
export async function slackApi(
  method: string,
  params: Params,
  token?: string,
  body?: FormData
): Promise<SlackAnswer> {
  let response: Response
  try {
    response = await fetch(`${slackApiBase()}/${method}`, {
      method: 'POST',
      headers: token ? { authorization: `Bearer ${token}` } : {},
      body: body ?? formBody(params),
      signal: AbortSignal.timeout(SLACK_TIMEOUT_MS)
    })
  } catch {
    throw new HttpError(503, 'slack_unavailable')
  }
  if (response.status === 429 || response.status >= 500) {
    const retryAfter = response.headers.get('retry-after')
    throw new HttpError(
      503,
      'slack_unavailable',
      {},
      retryAfter ? { 'retry-after': retryAfter } : {}
    )
  }
  let answer: Record<string, unknown>
  try {
    answer = (await response.json()) as Record<string, unknown>
  } catch {
    throw new HttpError(503, 'slack_unavailable')
  }
  if (answer.ok !== true) {
    const error = typeof answer.error === 'string' ? answer.error : 'unknown_error'
    throw new SlackApiError(method, error, answer.errors ?? answer.response_metadata)
  }
  return answer as SlackAnswer
}

/** Slack's refusal as `slack_refused`, with its reason for the desktop to show. */
export function slackRefused(error: SlackApiError): HttpError {
  const detail =
    error.detail === undefined ? error.error : `${error.error}: ${JSON.stringify(error.detail)}`
  return new HttpError(502, 'slack_refused', { message: detail.slice(0, 500) })
}

const str = (value: unknown): string | undefined =>
  typeof value === 'string' && value.length > 0 ? value : undefined

export const slackString = str

export function slackObject(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {}
}
