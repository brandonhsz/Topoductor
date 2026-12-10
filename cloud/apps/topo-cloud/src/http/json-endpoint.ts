import type { z } from 'zod'

/** A refusal the desktop reads: `{ error }` plus any fields it knows (e.g. `serverTime`). */
export class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    readonly extra: Record<string, unknown> = {}
  ) {
    super(code)
  }
}

export function jsonResponse(body: unknown, status = 200): Response {
  return Response.json(body, { status, headers: { 'cache-control': 'no-store' } })
}

/** Wraps a JSON route: errors become `{ error }` with their status, never a redirect or HTML. */
export function jsonEndpoint(
  handler: (request: Request) => Promise<unknown>
): (request: Request) => Promise<Response> {
  return async (request) => {
    try {
      return jsonResponse(await handler(request))
    } catch (error) {
      if (error instanceof HttpError) {
        return jsonResponse({ ...error.extra, error: error.code }, error.status)
      }
      console.error('[topo-cloud] request failed', error)
      return jsonResponse({ error: 'server_error' }, 500)
    }
  }
}

const MAX_BODY_BYTES = 64 * 1024

export async function readJsonBody<T extends z.ZodType>(
  request: Request,
  schema: T
): Promise<z.infer<T>> {
  const text = await request.text()
  if (text.length > MAX_BODY_BYTES) {
    throw new HttpError(413, 'request_too_large')
  }
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    throw new HttpError(400, 'invalid_request')
  }
  const parsed = schema.safeParse(value)
  if (!parsed.success) {
    throw new HttpError(400, 'invalid_request')
  }
  return parsed.data
}

export function bearerToken(request: Request): string | null {
  const match = /^Bearer ([A-Za-z0-9._~+/=-]{1,4096})$/.exec(
    request.headers.get('authorization') ?? ''
  )
  return match?.[1] ?? null
}
