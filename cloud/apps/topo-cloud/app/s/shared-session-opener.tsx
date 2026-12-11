'use client'

import { useEffect, useState } from 'react'
import { createBrowserKey } from '../sessions/web-session-seal'
import { api, errorText, waitForOffer, type CommandState } from '../sessions/web-session-offer-wait'

type Progress = { kind: 'working' } | { kind: 'ready'; url: string } | { kind: 'error'; message: string }

function post<T>(path: string, body: object): Promise<T> {
  return api<T>(path, { method: 'POST', body: JSON.stringify(body) })
}

/** The token rides in the URL fragment, so it never reaches a server log. */
async function openShared(token: string, cancelled: () => boolean): Promise<string> {
  const key = await createBrowserKey()
  const { commandId } = await post<{ commandId: string }>('/v1/web-sessions/share/open', {
    token,
    browserPublicKey: key.publicKey
  })
  return waitForOffer(
    commandId,
    key.privateKey,
    () => post<CommandState>('/v1/web-sessions/share/command', { token, commandId }),
    cancelled
  )
}

export function SharedSessionOpener() {
  const [progress, setProgress] = useState<Progress>({ kind: 'working' })

  useEffect(() => {
    let cancelled = false
    const token = window.location.hash.replace(/^#/, '')
    if (!/^[A-Za-z0-9_-]{43}$/.test(token)) {
      setProgress({ kind: 'error', message: errorText('share_not_found') })
      return
    }
    openShared(token, () => cancelled).then(
      (url) => {
        if (!cancelled) {
          setProgress({ kind: 'ready', url })
          window.location.replace(url)
        }
      },
      (error: unknown) => {
        if (!cancelled) {
          setProgress({ kind: 'error', message: errorText(error instanceof Error ? error.message : 'failed') })
        }
      }
    )
    return () => {
      cancelled = true
    }
  }, [])

  if (progress.kind === 'error') {
    return <div className="alert error">{progress.message}</div>
  }
  if (progress.kind === 'ready') {
    return (
      <p className="muted">
        Listo. Si no se abre solo, <a href={progress.url}>entra aquí</a>.
      </p>
    )
  }
  return <p className="muted">Conectando con la computadora que compartió esta sesión. Tarda unos segundos…</p>
}
