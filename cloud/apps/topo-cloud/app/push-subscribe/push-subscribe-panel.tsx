'use client'

// Saves this browser's Web Push subscription to the signed-in Topo account; every Topo host
// signed into the same account picks it up and pushes to it through the push gateway.

import { useCallback, useEffect, useState } from 'react'
import { api, errorText } from '../sessions/web-session-offer-wait'

type Support = 'checking' | 'unsupported' | 'needs-install' | 'ready'

type Status =
  | { kind: 'loading' }
  | { kind: 'off' }
  | { kind: 'on' }
  | { kind: 'working'; label: string }
  | { kind: 'error'; message: string }

type SavedSubscription = { id: string; endpoint: string; label: string; updatedAt: number }

const SERVICE_WORKER_PATH = '/push-sw.js'

function isStandalone(): boolean {
  const nav = navigator as Navigator & { standalone?: boolean }
  return window.matchMedia('(display-mode: standalone)').matches || nav.standalone === true
}

/** VAPID keys arrive base64url-encoded; pushManager.subscribe wants raw bytes. */
function urlBase64ToUint8Array(base64Url: string): Uint8Array<ArrayBuffer> {
  const padded =
    base64Url.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (base64Url.length % 4)) % 4)
  const binary = atob(padded)
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index++) {
    bytes[index] = binary.charCodeAt(index)
  }
  return bytes
}

function deviceLabel(): string {
  const agent = navigator.userAgent
  const labels: [boolean, string][] = [
    [/iPhone/.test(agent), 'iPhone'],
    [/iPad/.test(agent) || (/Macintosh/.test(agent) && navigator.maxTouchPoints > 1), 'iPad'],
    [/Android/.test(agent), 'Android'],
    [/Macintosh/.test(agent), 'Mac'],
    [/Windows/.test(agent), 'Windows']
  ]
  return labels.find(([matches]) => matches)?.[1] ?? 'Navegador'
}

async function currentSubscription(): Promise<PushSubscription | null> {
  const registration = await navigator.serviceWorker.getRegistration(SERVICE_WORKER_PATH)
  return (await registration?.pushManager.getSubscription()) ?? null
}

async function subscribeToPush(vapidPublicKey: string): Promise<PushSubscriptionJSON> {
  const registration = await navigator.serviceWorker.register(SERVICE_WORKER_PATH)
  await navigator.serviceWorker.ready
  const subscription =
    (await registration.pushManager.getSubscription()) ??
    (await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(vapidPublicKey)
    }))
  return subscription.toJSON()
}

async function saveToAccount(json: PushSubscriptionJSON): Promise<void> {
  if (!json.endpoint || !json.keys?.p256dh || !json.keys.auth) {
    throw new Error('push_subscription_incomplete')
  }
  await api('/web/push/subscriptions', {
    method: 'POST',
    body: JSON.stringify({
      endpoint: json.endpoint,
      keys: { p256dh: json.keys.p256dh, auth: json.keys.auth },
      label: deviceLabel()
    })
  })
}

const PUSH_ERRORS: Record<string, string> = {
  push_subscription_incomplete: 'El navegador no entregó una suscripción completa.',
  NotAllowedError: 'Permiso de notificaciones denegado. Actívalo en Ajustes → Notificaciones.',
  invalid_request: 'Este navegador usa un servicio push no soportado.'
}

function pushErrorText(error: unknown): string {
  const code = error instanceof Error ? (error.name !== 'Error' ? error.name : error.message) : ''
  return PUSH_ERRORS[code] ?? errorText(code || 'failed')
}

export function PushSubscribePanel({ vapidPublicKey }: { vapidPublicKey: string }) {
  const [support, setSupport] = useState<Support>('checking')
  const [status, setStatus] = useState<Status>({ kind: 'loading' })
  const [saved, setSaved] = useState<SavedSubscription[]>([])

  const refresh = useCallback(async () => {
    try {
      const [subscription, list] = await Promise.all([
        currentSubscription(),
        api<{ subscriptions: SavedSubscription[] }>('/web/push/subscriptions')
      ])
      setSaved(list.subscriptions)
      const json = subscription?.toJSON()
      const known = list.subscriptions.some((entry) => entry.endpoint === json?.endpoint)
      // A subscription the account lost (another account took it, or it was pruned) is saved again.
      if (json && !known) {
        await saveToAccount(json)
        setSaved((await api<{ subscriptions: SavedSubscription[] }>('/web/push/subscriptions')).subscriptions)
      }
      setStatus(json ? { kind: 'on' } : { kind: 'off' })
    } catch (error) {
      setStatus({ kind: 'error', message: pushErrorText(error) })
    }
  }, [])

  useEffect(() => {
    if (!('serviceWorker' in navigator) || !('PushManager' in window)) {
      setSupport(isStandalone() ? 'unsupported' : 'needs-install')
      return
    }
    setSupport(isStandalone() ? 'ready' : 'needs-install')
  }, [])

  useEffect(() => {
    if (support === 'ready') {
      void refresh()
    }
  }, [support, refresh])

  const enable = async () => {
    setStatus({ kind: 'working', label: 'Activando notificaciones…' })
    try {
      await saveToAccount(await subscribeToPush(vapidPublicKey))
      await refresh()
    } catch (error) {
      setStatus({ kind: 'error', message: pushErrorText(error) })
    }
  }

  const disable = async () => {
    setStatus({ kind: 'working', label: 'Desactivando…' })
    try {
      const subscription = await currentSubscription()
      if (subscription) {
        await api('/web/push/subscriptions/remove', {
          method: 'POST',
          body: JSON.stringify({ endpoint: subscription.endpoint })
        })
        await subscription.unsubscribe()
      }
      await refresh()
    } catch (error) {
      setStatus({ kind: 'error', message: pushErrorText(error) })
    }
  }

  if (support === 'checking') {
    return <p className="muted">Cargando…</p>
  }
  if (support === 'unsupported') {
    return (
      <div className="alert error" role="alert">
        Este navegador no soporta notificaciones push.
      </div>
    )
  }
  if (support === 'needs-install') {
    return (
      <div className="alert notice" role="status">
        Antes de activar notificaciones, agrega esta página a tu pantalla de inicio (Compartir →
        Agregar a inicio) y ábrela desde ahí. Requiere iOS 16.4 o posterior.
      </div>
    )
  }

  return (
    <div className="sessions">
      {status.kind === 'working' ? (
        <div className="alert notice" role="status">
          {status.label}
        </div>
      ) : null}
      {status.kind === 'error' ? (
        <div className="alert error" role="alert">
          {status.message}
        </div>
      ) : null}
      {status.kind === 'on' ? (
        <div className="alert notice" role="status">
          Notificaciones activadas. Te llegarán desde cualquier Topo con sesión iniciada en esta
          cuenta.
        </div>
      ) : null}

      <div className="row-actions">
        {status.kind === 'on' ? (
          <button type="button" onClick={() => void disable()}>
            Desactivar en este dispositivo
          </button>
        ) : (
          <button
            type="button"
            disabled={status.kind === 'working' || status.kind === 'loading'}
            onClick={() => void enable()}
          >
            Activar notificaciones
          </button>
        )}
      </div>

      {saved.length > 0 ? (
        <>
          <h2>Dispositivos suscritos</h2>
          <ul className="rows">
            {saved.map((entry) => (
              <li key={entry.id} className="row">
                <div className="row-main">
                  <div className="row-title">{entry.label}</div>
                  <div className="row-meta muted">
                    Actualizado {new Date(entry.updatedAt).toLocaleString()}
                  </div>
                </div>
              </li>
            ))}
          </ul>
        </>
      ) : null}
    </div>
  )
}
