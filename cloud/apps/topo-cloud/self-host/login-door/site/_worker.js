// The public side of a tailnet-only Topo Cloud: hands every request to the gate on the owner's PC
// (Caddyfile), which decides what may pass. A Pages worker because Pages takes a custom subdomain
// whose DNS lives elsewhere.
export default {
  async fetch(request, env) {
    const incoming = new URL(request.url)
    // Assigned by parts: resolving `//elsewhere/x` against a base would send the key to that host.
    const target = new URL(env.GATE_ORIGIN)
    target.pathname = incoming.pathname
    target.search = incoming.search

    const headers = new Headers(request.headers)
    headers.set('x-door-key', env.DOOR_KEY)
    headers.set('x-door-client', request.headers.get('cf-connecting-ip') ?? '')
    try {
      const answer = await fetch(target, {
        method: request.method,
        headers,
        body: request.body,
        redirect: 'manual',
        signal: AbortSignal.timeout(12_000)
      })
      // 520 to 530 are Cloudflare's own pages for "can't reach that host", not answers from the PC.
      if (answer.status < 520 || answer.status > 530) {
        return answer
      }
    } catch {
      // Unreachable: answered below.
    }
    // Never a 401 or 404: apps would sign out or forget queued work.
    return Response.json(
      { error: 'topo_cloud_offline' },
      { status: 503, headers: { 'retry-after': '60', 'cache-control': 'no-store' } }
    )
  }
}
