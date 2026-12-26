import { errorMessage } from '../errors/error-message'
// One signed-in call to Topo Cloud, the same for every account route a host or phone uses.
export type AccountCloudCallResult<T> =
  | { status: 'ok'; value: T }
  | { status: 'signed-out' }
  | { status: 'failed'; error: string; httpStatus?: number }

export type AccountCloudDeps = {
  apiBaseUrl: string
  fetch: typeof globalThis.fetch
  /** Refreshes the sign-in once on a 401 the platform's own way; `signed-out` once it can't. */
  withAccessToken: <T>(
    operation: (accessToken: string) => Promise<T>
  ) => Promise<{ status: 'ok'; value: T } | { status: 'signed-out' }>
  /** The platform's HTTP error, so its session refresh recognizes a rejected access token. */
  httpError?: (statusCode: number, errorCode: string | undefined) => Error
}

type HttpFailure = { statusCode: number; errorCode?: string; message: string }

class AccountCloudHttpError extends Error {
  constructor(
    readonly statusCode: number,
    readonly errorCode: string | undefined
  ) {
    super(errorCode ?? `HTTP ${statusCode}`)
  }
}

function asHttpFailure(error: unknown): HttpFailure | null {
  if (!(error instanceof Error)) {
    return null
  }
  const statusCode: unknown = Reflect.get(error, 'statusCode')
  const errorCode: unknown = Reflect.get(error, 'errorCode')
  return typeof statusCode === 'number'
    ? {
        statusCode,
        errorCode: typeof errorCode === 'string' ? errorCode : undefined,
        message: error.message
      }
    : null
}

export function accountCloudCaller(deps: AccountCloudDeps) {
  const httpError =
    deps.httpError ?? ((statusCode, errorCode) => new AccountCloudHttpError(statusCode, errorCode))
  const post = async (
    path: string,
    accessToken: string,
    body: Record<string, unknown>,
    timeoutMs: number,
    signal?: AbortSignal
  ): Promise<unknown> => {
    const timeout = AbortSignal.timeout(timeoutMs)
    const response = await deps.fetch(new URL(path, `${deps.apiBaseUrl}/`).toString(), {
      method: 'POST',
      headers: { authorization: `Bearer ${accessToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({ v: 1, ...body }),
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout
    })
    const json: unknown = await response.json().catch(() => null)
    if (!response.ok) {
      const code =
        json && typeof json === 'object' && 'error' in json ? String(json.error) : undefined
      throw httpError(response.status, code)
    }
    return json
  }
  const run = async <T>(
    operation: (accessToken: string) => Promise<T>
  ): Promise<AccountCloudCallResult<T>> => {
    try {
      const answer = await deps.withAccessToken(operation)
      return answer.status === 'ok' ? answer : { status: 'signed-out' }
    } catch (error) {
      const http = asHttpFailure(error)
      if (http) {
        return http.statusCode === 401
          ? { status: 'signed-out' }
          : { status: 'failed', error: http.errorCode ?? http.message, httpStatus: http.statusCode }
      }
      return { status: 'failed', error: errorMessage(error) }
    }
  }
  return { post, run }
}
