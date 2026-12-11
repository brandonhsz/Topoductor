'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { createBrowserKey, openSealedOffer } from './web-session-seal'
import { type HostRepo, VisibleReposPicker } from './visible-repos-picker'

type Host = {
  machineId: string
  label: string
  platform: string
  topoVersion: string
  webClient: boolean
  online: boolean
  lastSeenAt: number
  repos: HostRepo[] | null
}

type Session = {
  id: string
  machineId: string
  hostLabel: string
  state: 'starting' | 'ready' | 'stopping' | 'stopped' | 'failed'
  createdAt: number
  expiresAt: number
  error: string | null
}

type Progress =
  | { kind: 'idle' }
  | { kind: 'working'; label: string }
  | { kind: 'ready'; url: string }
  | { kind: 'error'; message: string }

const TTL_OPTIONS = [
  { minutes: 30, label: '30 min' },
  { minutes: 60, label: '1 h' },
  { minutes: 120, label: '2 h' },
  { minutes: 240, label: '4 h' },
  { minutes: 480, label: '8 h' },
  { minutes: 720, label: '12 h' }
]
const REFRESH_MS = 5_000
const COMMAND_POLL_MS = 1_000
const COMMAND_WAIT_MS = 90_000

const ERRORS: Record<string, string> = {
  host_offline: 'El host no está en línea. Abre Topo en ese equipo e inténtalo de nuevo.',
  host_unknown: 'Ese host ya no está registrado.',
  host_without_web_client: 'Ese host no tiene cliente web (instalación solo servidor).',
  too_many_sessions: 'Ya tienes 5 sesiones encendidas. Apaga alguna primero.',
  session_ended: 'La sesión ya terminó.',
  session_not_found: 'La sesión ya no existe.',
  signed_out: 'Tu sesión de Topo Cloud expiró. Vuelve a iniciar sesión.',
  timeout: 'El host no respondió a tiempo. Revisa que Topo siga abierto en ese equipo.',
  cloudflared_unavailable: 'El host no pudo levantar el túnel (cloudflared no disponible).',
  cloudflared_download_failed: 'El host no pudo descargar cloudflared. Instálalo (brew install cloudflared) o revisa su red.',
  cloudflared_checksum_mismatch: 'La descarga de cloudflared no pasó la verificación de integridad.',
  cloudflared_unsupported_platform: 'No hay cloudflared para la plataforma de ese host; instálalo a mano.',
  tunnel_start_timeout: 'El túnel de Cloudflare tardó demasiado en arrancar.',
  tunnel_unreachable: 'El túnel arrancó pero no respondió. Inténtalo de nuevo.',
  tunnel_exited: 'El túnel de Cloudflare se cerró.',
  runtime_listener_unavailable: 'El servidor de Topo en ese host no está escuchando.',
  sealed_offer_invalid: 'No se pudo abrir la respuesta del host.'
}

function errorText(code: string): string {
  // Host errors may carry a log tail after the code ("tunnel_unreachable: …").
  const key = code.split(':')[0]?.trim() ?? code
  return ERRORS[key] ?? `No se pudo completar (${code}).`
}

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, {
    ...init,
    headers: { ...(init?.body ? { 'content-type': 'application/json' } : {}), ...init?.headers },
    credentials: 'same-origin',
    cache: 'no-store'
  })
  const body = (await response.json().catch(() => ({}))) as T & { error?: string }
  if (!response.ok) {
    throw new Error(body.error ?? `http_${response.status}`)
  }
  return body
}

function timeLeft(expiresAt: number, now: number): string {
  const minutes = Math.max(0, Math.round((expiresAt - now) / 60_000))
  return minutes >= 60 ? `${Math.floor(minutes / 60)} h ${minutes % 60} min` : `${minutes} min`
}

const STATE_LABELS: Record<Session['state'], string> = {
  starting: 'Encendiendo',
  ready: 'Encendida',
  stopping: 'Apagando',
  stopped: 'Apagada',
  failed: 'Falló'
}

/** Asks the host for an offer sealed to a fresh key, waits for it and opens it. */
type MirrorChoice = { settings: boolean; layout: boolean }
const DEFAULT_MIRROR: MirrorChoice = { settings: true, layout: true }
const MIRROR_BY_SESSION_KEY = 'topo-cloud.sessions.mirror.v1'

// The web client reads `mirror=` from the link to follow the host's desktop app; see web-desktop-mirror.ts.
function withMirror(url: string, mirror: MirrorChoice): string {
  const parts = [mirror.settings ? 'settings' : '', mirror.layout ? 'layout' : ''].filter(Boolean)
  return parts.length > 0 ? `${url}&mirror=${parts.join(',')}` : url
}

function rememberedMirror(sessionId: string): MirrorChoice {
  try {
    const stored: Record<string, MirrorChoice> = JSON.parse(localStorage.getItem(MIRROR_BY_SESSION_KEY) ?? '{}')
    return stored[sessionId] ?? DEFAULT_MIRROR
  } catch {
    return DEFAULT_MIRROR
  }
}

function rememberMirror(sessionId: string, mirror: MirrorChoice): void {
  try {
    const stored: Record<string, MirrorChoice> = JSON.parse(localStorage.getItem(MIRROR_BY_SESSION_KEY) ?? '{}')
    localStorage.setItem(MIRROR_BY_SESSION_KEY, JSON.stringify({ ...stored, [sessionId]: mirror }))
  } catch {
    // A browser without storage mirrors with the defaults when the session is reopened.
  }
}

async function waitForOffer(
  commandId: string,
  privateKey: CryptoKey,
  cancelled: () => boolean
): Promise<string> {
  const started = Date.now()
  while (Date.now() - started < COMMAND_WAIT_MS) {
    if (cancelled()) {
      throw new Error('cancelled')
    }
    const command = await api<{ state: string; sealedOffer?: string; error?: string }>(
      `/web/sessions/commands/${encodeURIComponent(commandId)}`
    )
    if (command.state === 'done' && command.sealedOffer) {
      return (await openSealedOffer(command.sealedOffer, privateKey, commandId)).webClientUrl
    }
    if (command.state === 'failed') {
      throw new Error(command.error ?? 'failed')
    }
    await new Promise((resolve) => setTimeout(resolve, COMMAND_POLL_MS))
  }
  throw new Error('timeout')
}

export function WebSessionsPanel() {
  const [hosts, setHosts] = useState<Host[] | null>(null)
  const [sessions, setSessions] = useState<Session[]>([])
  const [loadError, setLoadError] = useState<string | null>(null)
  const [ttl, setTtl] = useState<Record<string, number>>({})
  const [mirrors, setMirrors] = useState<Record<string, MirrorChoice>>({})
  const [visibleRepos, setVisibleRepos] = useState<Record<string, string[] | null>>({})
  const [progress, setProgress] = useState<Progress>({ kind: 'idle' })
  const [now, setNow] = useState(() => Date.now())
  const unmounted = useRef(false)

  const refresh = useCallback(async () => {
    try {
      const data = await api<{ hosts: Host[]; sessions: Session[] }>('/web/sessions')
      setHosts(data.hosts)
      setSessions(data.sessions)
      setLoadError(null)
    } catch (error) {
      setLoadError(errorText(error instanceof Error ? error.message : 'failed'))
    }
    setNow(Date.now())
  }, [])

  useEffect(() => {
    unmounted.current = false
    void refresh()
    const timer = setInterval(() => void refresh(), REFRESH_MS)
    return () => {
      unmounted.current = true
      clearInterval(timer)
    }
  }, [refresh])

  const openWith = async (
    label: string,
    mirror: MirrorChoice,
    ask: (publicKey: string) => Promise<{ commandId: string; sessionId?: string }>
  ) => {
    setProgress({ kind: 'working', label })
    try {
      const key = await createBrowserKey()
      const { commandId, sessionId } = await ask(key.publicKey)
      if (sessionId) {
        rememberMirror(sessionId, mirror)
      }
      void refresh()
      const url = withMirror(await waitForOffer(commandId, key.privateKey, () => unmounted.current), mirror)
      setProgress({ kind: 'ready', url })
      window.location.assign(url)
    } catch (error) {
      setProgress({ kind: 'error', message: errorText(error instanceof Error ? error.message : 'failed') })
      void refresh()
    }
  }

  const start = (host: Host) =>
    openWith(`Encendiendo túnel en ${host.label}…`, mirrors[host.machineId] ?? DEFAULT_MIRROR, (browserPublicKey) =>
      api<{ commandId: string; sessionId: string }>('/web/sessions', {
        method: 'POST',
        body: JSON.stringify({
          machineId: host.machineId,
          ttlMinutes: ttl[host.machineId] ?? 120,
          browserPublicKey,
          ...(host.repos && visibleRepos[host.machineId] ? { visibleRepoIds: visibleRepos[host.machineId] } : {})
        })
      })
    )

  const reopen = (session: Session) =>
    openWith(`Abriendo sesión en ${session.hostLabel}…`, rememberedMirror(session.id), (browserPublicKey) =>
      api<{ commandId: string }>(`/web/sessions/${encodeURIComponent(session.id)}/open`, {
        method: 'POST',
        body: JSON.stringify({ browserPublicKey })
      })
    )

  const stop = async (session: Session) => {
    try {
      await api(`/web/sessions/${encodeURIComponent(session.id)}/stop`, { method: 'POST' })
    } catch (error) {
      setProgress({ kind: 'error', message: errorText(error instanceof Error ? error.message : 'failed') })
    }
    void refresh()
  }

  const busy = progress.kind === 'working'
  const live = sessions.filter((s) => s.state !== 'stopped' && s.state !== 'failed')
  const ended = sessions.filter((s) => s.state === 'stopped' || s.state === 'failed')

  return (
    <div className="sessions">
      {loadError ? (
        <div className="alert error" role="alert">
          {loadError}
        </div>
      ) : null}
      {progress.kind === 'working' ? (
        <div className="alert notice" role="status">
          {progress.label}
        </div>
      ) : null}
      {progress.kind === 'ready' ? (
        <div className="alert notice" role="status">
          Sesión lista. <a href={progress.url}>Abrir sesión</a>
        </div>
      ) : null}
      {progress.kind === 'error' ? (
        <div className="alert error" role="alert">
          {progress.message}
        </div>
      ) : null}

      <h2>Hosts</h2>
      {hosts === null ? (
        <p className="muted">Cargando…</p>
      ) : hosts.length === 0 ? (
        <p className="muted">
          Aún no hay hosts. En el equipo que quieres usar, abre Topo, inicia sesión en Topo Cloud y
          activa Settings → Remote Topo Servers → «Sesiones web desde Topo Cloud». Topo debe quedar
          abierto en ese equipo.
        </p>
      ) : (
        <ul className="rows">
          {hosts.map((host) => (
            <li key={host.machineId} className="row">
              <div className="row-main">
                <div className="row-title">
                  <span className={host.online ? 'dot online' : 'dot'} aria-hidden />
                  {host.label}
                </div>
                <div className="row-meta muted">
                  {host.platform} · Topo {host.topoVersion} · {host.online ? 'En línea' : 'Desconectado'}
                </div>
                {!host.webClient ? (
                  <div className="row-meta muted">
                    Este host no tiene cliente web (instalación solo servidor).
                  </div>
                ) : null}
              </div>
              {host.online && host.webClient ? (
                <div className="row-actions">
                  <select
                    aria-label={`Duración en ${host.label}`}
                    value={ttl[host.machineId] ?? 120}
                    onChange={(event) =>
                      setTtl((current) => ({ ...current, [host.machineId]: Number(event.target.value) }))
                    }
                  >
                    {TTL_OPTIONS.map((option) => (
                      <option key={option.minutes} value={option.minutes}>
                        {option.label}
                      </option>
                    ))}
                  </select>
                  {(['settings', 'layout'] as const).map((part) => (
                    <label key={part} className="check">
                      <input
                        type="checkbox"
                        checked={(mirrors[host.machineId] ?? DEFAULT_MIRROR)[part]}
                        onChange={(event) =>
                          setMirrors((current) => ({
                            ...current,
                            [host.machineId]: {
                              ...(current[host.machineId] ?? DEFAULT_MIRROR),
                              [part]: event.target.checked
                            }
                          }))
                        }
                      />
                      {part === 'settings' ? 'Mis ajustes y atajos' : 'Mi layout'}
                    </label>
                  ))}
                  <button
                    type="button"
                    disabled={busy || visibleRepos[host.machineId]?.length === 0}
                    onClick={() => void start(host)}
                  >
                    Encender
                  </button>
                  {host.repos && host.repos.length > 0 ? (
                    <VisibleReposPicker
                      hostLabel={host.label}
                      repos={host.repos}
                      selected={visibleRepos[host.machineId] ?? null}
                      onChange={(next) => setVisibleRepos((current) => ({ ...current, [host.machineId]: next }))}
                    />
                  ) : null}
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      )}

      <h2>Sesiones encendidas</h2>
      {live.length === 0 ? (
        <p className="muted">Ninguna.</p>
      ) : (
        <ul className="rows">
          {live.map((session) => (
            <li key={session.id} className="row">
              <div className="row-main">
                <div className="row-title">{session.hostLabel}</div>
                <div className="row-meta muted">
                  {STATE_LABELS[session.state]} · quedan {timeLeft(session.expiresAt, now)}
                </div>
              </div>
              <div className="row-actions">
                <button
                  type="button"
                  className="secondary"
                  disabled={busy || session.state === 'stopping'}
                  onClick={() => void reopen(session)}
                >
                  Abrir
                </button>
                <button
                  type="button"
                  className="danger"
                  disabled={session.state === 'stopping'}
                  onClick={() => void stop(session)}
                >
                  Apagar
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}

      {ended.length > 0 ? (
        <>
          <h2>Recientes</h2>
          <ul className="rows">
            {ended.map((session) => (
              <li key={session.id} className="row">
                <div className="row-main">
                  <div className="row-title">{session.hostLabel}</div>
                  <div className="row-meta muted">
                    {STATE_LABELS[session.state]} · {new Date(session.createdAt).toLocaleString('es')}
                    {session.error ? ` · ${errorText(session.error)}` : ''}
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
