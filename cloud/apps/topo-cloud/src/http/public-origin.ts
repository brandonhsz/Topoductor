/**
 * The origin people and desktops reach this app at. TOPO_CLOUD_PUBLIC_URL pins it (set it in
 * production); otherwise the Host the browser used, since Next rewrites `request.url` to localhost.
 */
export function publicOrigin(request: Request, env: NodeJS.ProcessEnv = process.env): string {
  const configured = env.TOPO_CLOUD_PUBLIC_URL?.trim()
  if (configured) {
    return new URL(configured).origin
  }
  const url = new URL(request.url)
  const host = request.headers.get('x-forwarded-host')?.split(',')[0]?.trim() || request.headers.get('host')
  const proto = request.headers.get('x-forwarded-proto')?.split(',')[0]?.trim()
  if (!host || !/^[A-Za-z0-9.-]+(:\d+)?$|^\[[0-9a-fA-F:]+\](:\d+)?$/.test(host)) {
    return url.origin
  }
  const protocol = proto === 'https' || proto === 'http' ? `${proto}:` : url.protocol
  return `${protocol}//${host}`
}

export function clientIp(request: Request): string {
  const forwarded = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim()
  return forwarded || request.headers.get('x-real-ip')?.trim() || 'unknown'
}
