// One Cloudflare quick tunnel (no account) from a public https URL to this host's runtime listener.
import type { ChildProcess } from 'node:child_process'
import { spawnProcess } from '@topo/process-host'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

const TUNNEL_URL_PATTERN = /https:\/\/[a-z0-9-]+\.trycloudflare\.com/i
const CONNECTED_PATTERN = /Registered tunnel connection/i
// trycloudflare.com caps how many quick tunnels one network may request in a while.
const RATE_LIMITED_PATTERN = /provisioning failed with status 429/i
export const QUICK_TUNNEL_RATE_LIMITED = 'tunnel_rate_limited'
const START_TIMEOUT_MS = 45_000
// A lookup before Cloudflare publishes the name caches NXDOMAIN in the OS resolver, so wait first.
const DNS_PUBLISH_WAIT_MS = 6_000
const REACHABLE_TIMEOUT_MS = 40_000
const REACHABLE_RETRY_MS = 1_000
const STOP_GRACE_MS = 3_000
const LOG_TAIL_CHARS = 2_000
const RATE_LIMIT_WAITS_MS = [10_000, 25_000]

export type QuickTunnel = {
  publicUrl: string
  /** Settles once the cloudflared process is gone, however it ended. */
  exited: Promise<void>
  stop: () => Promise<void>
}

export type QuickTunnelOptions = {
  binary: string
  /** The loopback origin cloudflared forwards to, e.g. http://127.0.0.1:6768. */
  origin: string
  /** Holds the empty config file that keeps ~/.cloudflared/config.yml out of quick tunnels. */
  workFolder: string
  /** Path the tunnel must answer before it counts as up. */
  probePath: string
  fetchImpl?: typeof globalThis.fetch
}

function stopProcess(child: ChildProcess, exited: Promise<void>): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) {
    return exited
  }
  child.kill()
  const force = setTimeout(() => child.kill('SIGKILL'), STOP_GRACE_MS)
  force.unref?.()
  return exited.finally(() => clearTimeout(force))
}

async function waitUntilReachable(
  url: string,
  fetchImpl: typeof globalThis.fetch,
  exited: () => boolean
): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, DNS_PUBLISH_WAIT_MS))
  const deadline = Date.now() + REACHABLE_TIMEOUT_MS
  while (Date.now() < deadline && !exited()) {
    const response = await fetchImpl(url, { method: 'GET', redirect: 'manual' }).catch(() => null)
    // Any answer from the runtime (even 404) proves the tunnel and its DNS name are live.
    if (response && response.status < 500) {
      return
    }
    await new Promise((resolve) => setTimeout(resolve, REACHABLE_RETRY_MS))
  }
  throw new Error(exited() ? 'tunnel_exited' : 'tunnel_unreachable')
}

/** Waits out trycloudflare.com's rate limit a couple of times before giving up. */
export async function startQuickTunnelWithRetry(
  options: QuickTunnelOptions,
  waitsMs: readonly number[] = RATE_LIMIT_WAITS_MS,
  start: (options: QuickTunnelOptions) => Promise<QuickTunnel> = startQuickTunnel
): Promise<QuickTunnel> {
  for (const waitMs of waitsMs) {
    try {
      return await start(options)
    } catch (error) {
      if (!(error instanceof Error) || error.message !== QUICK_TUNNEL_RATE_LIMITED) {
        throw error
      }
      await new Promise((resolve) => setTimeout(resolve, waitMs))
    }
  }
  return start(options)
}

export async function startQuickTunnel(options: QuickTunnelOptions): Promise<QuickTunnel> {
  await mkdir(options.workFolder, { recursive: true })
  const emptyConfig = join(options.workFolder, 'quick-tunnel.yml')
  await writeFile(emptyConfig, '{}\n')
  const child = spawnProcess({
    program: options.binary,
    args: [
      'tunnel',
      '--no-autoupdate',
      '--config',
      emptyConfig,
      '--metrics',
      '127.0.0.1:0',
      '--url',
      options.origin
    ],
    stdio: ['ignore', 'pipe', 'pipe']
  })
  let ended = false
  const exited = new Promise<void>((resolve) => {
    child.once('exit', () => resolve())
    child.once('error', () => resolve())
  }).finally(() => {
    ended = true
  })
  let log = ''
  let publicUrl: string | null = null
  try {
    publicUrl = await new Promise<string>((resolve, reject) => {
      let found: string | null = null
      const timer = setTimeout(() => reject(new Error('tunnel_start_timeout')), START_TIMEOUT_MS)
      const onData = (chunk: Buffer) => {
        log = (log + chunk.toString('utf8')).slice(-LOG_TAIL_CHARS)
        found ??= TUNNEL_URL_PATTERN.exec(log)?.[0] ?? null
        if (found && CONNECTED_PATTERN.test(log)) {
          clearTimeout(timer)
          resolve(found)
        }
      }
      child.stdout?.on('data', onData)
      child.stderr?.on('data', onData)
      child.once('error', (error) => {
        clearTimeout(timer)
        reject(error)
      })
      void exited.then(() => {
        clearTimeout(timer)
        reject(new Error('tunnel_exited'))
      })
    })
    await waitUntilReachable(
      `${publicUrl}${options.probePath}`,
      options.fetchImpl ?? globalThis.fetch,
      () => ended
    )
  } catch (error) {
    await stopProcess(child, exited)
    if (RATE_LIMITED_PATTERN.test(log)) {
      throw new Error(QUICK_TUNNEL_RATE_LIMITED)
    }
    const tail = log.trim().split('\n').slice(-3).join(' | ')
    throw new Error(
      `${error instanceof Error ? error.message : String(error)}${tail ? `: ${tail}` : ''}`
    )
  }
  // Keep draining output so a chatty cloudflared never blocks on a full pipe.
  child.stdout?.resume()
  child.stderr?.resume()
  return { publicUrl, exited, stop: () => stopProcess(child, exited) }
}
