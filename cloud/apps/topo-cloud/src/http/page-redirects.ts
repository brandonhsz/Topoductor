import { publicOrigin } from './public-origin'

export function redirectTo(location: string, cookie?: string): Response {
  const headers = new Headers({ location, 'cache-control': 'no-store' })
  if (cookie) {
    headers.append('set-cookie', cookie)
  }
  return new Response(null, { status: 303, headers })
}

export function pageUrl(
  request: Request,
  path: string,
  params: Record<string, string | undefined>
): string {
  const url = new URL(path, publicOrigin(request))
  for (const [key, value] of Object.entries(params)) {
    if (value) {
      url.searchParams.set(key, value)
    }
  }
  return url.toString()
}
