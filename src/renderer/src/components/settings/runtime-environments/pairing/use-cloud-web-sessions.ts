import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import type { RuntimeClientTarget } from '../../../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import type {
  WebSessionLink,
  WebSessionListing
} from '../../../../../../shared/rpc-contract/client-ui/web-session-params'
import { hasRuntimeRpcErrorCode } from '../../../../../../shared/remote-runtime/rpc/runtime-rpc-error-code'
import { errorMessage } from '../../../../../../shared/errors/error-message'
import { installWindowVisibilityInterval } from '@/lib/window-activity/window-visibility-interval'
import { useTranslate } from '@/i18n/use-translate'

const POLL_MS = 10_000
const LIST_TIMEOUT_MS = 15_000
// Starting waits for a Cloudflare tunnel, and for its rate limit a couple of times.
const START_TIMEOUT_MS = 150_000

export type CloudWebSession = WebSessionListing['sessions'][number]

type Settled<T> = { ok: true; value: T } | { ok: false; error: unknown }

function settle<T>(promise: Promise<T>): Promise<Settled<T>> {
  return promise.then(
    (value) => ({ ok: true as const, value }),
    (error: unknown) => ({ ok: false as const, error })
  )
}

export type CloudWebSessions = {
  /** null until the host answers; false for an older host without the methods. */
  supported: boolean | null
  sessions: CloudWebSession[]
  now: number
  starting: boolean
  busySessionId: string | null
  /** With a name, whoever opens the session reaches only that person's private folder. */
  start: (ttlMinutes: number, privateFolderName?: string) => Promise<void>
  /** Resolves to a link this browser has not used yet, or null after a toast. */
  freshLink: (sessionId: string) => Promise<string | null>
  stop: (sessionId: string) => Promise<void>
}

/** This host's web sessions; callers key it by host so one host's replies never reach another. */
export function useCloudWebSessions(owner: RuntimeClientTarget): CloudWebSessions {
  // Settings may hand a new target object each render; polling must not restart for it.
  const environmentId = owner.kind === 'environment' ? owner.environmentId : null
  const target = useMemo<RuntimeClientTarget>(
    () => (environmentId ? { kind: 'environment', environmentId } : { kind: 'local' }),
    [environmentId]
  )
  const [supported, setSupported] = useState<boolean | null>(null)
  const [sessions, setSessions] = useState<CloudWebSession[]>([])
  const [now, setNow] = useState(() => Date.now())
  const [starting, setStarting] = useState(false)
  const [busySessionId, setBusySessionId] = useState<string | null>(null)
  const mounted = useRef(true)
  const t = useTranslate()
  // Start's own link still works once, so the first open or copy spends it.
  const unusedLinks = useRef(new Map<string, string>())

  const refresh = useCallback(async (): Promise<void> => {
    try {
      const listing = await callRuntimeRpc<WebSessionListing>(
        target,
        'settings.webSessionList',
        undefined,
        { timeoutMs: LIST_TIMEOUT_MS, background: true }
      )
      if (!mounted.current) {
        return
      }
      setSupported(true)
      setSessions(listing.sessions)
      setNow(Date.now())
      const live = new Set(listing.sessions.map((session) => session.sessionId))
      for (const id of unusedLinks.current.keys()) {
        if (!live.has(id)) {
          unusedLinks.current.delete(id)
        }
      }
    } catch (error) {
      if (!mounted.current) {
        return
      }
      if (hasRuntimeRpcErrorCode(error, 'method_not_found')) {
        setSupported(false)
        return
      }
      // A host that is briefly unreachable keeps its last list; the next poll tries again.
      console.warn('Failed to list web sessions:', error)
    }
  }, [target])

  useEffect(() => {
    mounted.current = true
    void refresh()
    const uninstall = installWindowVisibilityInterval({
      run: () => void refresh(),
      intervalMs: POLL_MS
    })
    return () => {
      mounted.current = false
      uninstall()
    }
  }, [refresh])

  const start = useCallback(
    async (ttlMinutes: number, privateFolderName?: string): Promise<void> => {
      setStarting(true)
      const result = await settle(
        callRuntimeRpc<WebSessionLink>(
          target,
          'settings.webSessionStart',
          { ttlMinutes, ...(privateFolderName ? { privateFolderName } : {}) },
          { timeoutMs: START_TIMEOUT_MS }
        )
      )
      if (!mounted.current) {
        return
      }
      setStarting(false)
      if (!result.ok) {
        const message = errorMessage(result.error)
        toast.error(
          message.includes('tunnel_rate_limited')
            ? t(
                'components.settings.cloudWebSessions.rateLimited',
                'Cloudflare is limiting new tunnels from this network. Try again in a few minutes.'
              )
            : message
        )
        return
      }
      const link = result.value
      unusedLinks.current.set(link.sessionId, link.url)
      setSessions((prev) => [
        ...prev.filter((session) => session.sessionId !== link.sessionId),
        {
          sessionId: link.sessionId,
          expiresAt: link.expiresAt,
          ...(privateFolderName ? { privateFolderName } : {})
        }
      ])
      setNow(Date.now())
      // The listing carries the session's share link.
      void refresh()
    },
    [target, refresh, t]
  )

  const freshLink = useCallback(
    async (sessionId: string): Promise<string | null> => {
      const unused = unusedLinks.current.get(sessionId)
      if (unused) {
        unusedLinks.current.delete(sessionId)
        return unused
      }
      setBusySessionId(sessionId)
      const result = await settle(
        callRuntimeRpc<WebSessionLink>(
          target,
          'settings.webSessionLink',
          { sessionId },
          { timeoutMs: LIST_TIMEOUT_MS }
        )
      )
      if (!mounted.current) {
        return result.ok ? result.value.url : null
      }
      setBusySessionId(null)
      if (!result.ok) {
        toast.error(errorMessage(result.error))
        void refresh()
        return null
      }
      return result.value.url
    },
    [target, refresh]
  )

  const stop = useCallback(
    async (sessionId: string): Promise<void> => {
      setBusySessionId(sessionId)
      const result = await settle(
        callRuntimeRpc(
          target,
          'settings.webSessionStop',
          { sessionId },
          { timeoutMs: LIST_TIMEOUT_MS }
        )
      )
      if (!mounted.current) {
        return
      }
      setBusySessionId(null)
      if (!result.ok) {
        toast.error(errorMessage(result.error))
        return
      }
      unusedLinks.current.delete(sessionId)
      setSessions((prev) => prev.filter((session) => session.sessionId !== sessionId))
    },
    [target]
  )

  return { supported, sessions, now, starting, busySessionId, start, freshLink, stop }
}
