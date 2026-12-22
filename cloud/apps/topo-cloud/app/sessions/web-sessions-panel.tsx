'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { createBrowserKey } from './web-session-seal'
import { api, errorText, waitForOffer, withDefaultMirror } from './web-session-offer-wait'

type Host = {
  machineId: string
  label: string
  platform: string
  topoVersion: string
  webClient: boolean
  online: boolean
  lastSeenAt: number
  privateFolders?: boolean
}

type Session = {
  id: string
  machineId: string
  hostLabel: string
  state: 'starting' | 'ready' | 'stopping' | 'stopped' | 'failed'
  privateFolderName: string | null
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

export function WebSessionsPanel() {
  const [hosts, setHosts] = useState<Host[] | null>(null)
  const [sessions, setSessions] = useState<Session[]>([])
  const [loadError, setLoadError] = useState<string | null>(null)
  const [ttl, setTtl] = useState<Record<string, number>>({})
  // Per host: empty gives the session the host's projects; a name, that person's own folder workspace.
  const [folderName, setFolderName] = useState<Record<string, string>>({})
  const [privateMode, setPrivateMode] = useState<Record<string, boolean>>({})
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
    ask: (publicKey: string) => Promise<{ commandId: string; sessionId?: string }>
  ) => {
    setProgress({ kind: 'working', label })
    try {
      const key = await createBrowserKey()
      const { commandId } = await ask(key.publicKey)
      void refresh()
      const url = withDefaultMirror(await waitForOffer(
          commandId,
          key.privateKey,
          () => api(`/web/sessions/commands/${encodeURIComponent(commandId)}`),
          () => unmounted.current
        ))
      setProgress({ kind: 'ready', url })
      window.location.assign(url)
    } catch (error) {
      setProgress({ kind: 'error', message: errorText(error instanceof Error ? error.message : 'failed') })
      void refresh()
    }
  }

  const start = (host: Host) => {
    const wantsPrivate = host.privateFolders === true && privateMode[host.machineId] === true
    const privateFolderName = wantsPrivate ? (folderName[host.machineId] ?? '').trim() : ''
    if (wantsPrivate && !privateFolderName) {
      setProgress({ kind: 'error', message: 'Escribe el nombre de la persona para su carpeta privada.' })
      return
    }
    return openWith(`Encendiendo túnel en ${host.label}…`, (browserPublicKey) =>
      api<{ commandId: string; sessionId: string }>('/web/sessions', {
        method: 'POST',
        body: JSON.stringify({
          machineId: host.machineId,
          ttlMinutes: ttl[host.machineId] ?? 120,
          browserPublicKey,
          ...(privateFolderName ? { privateFolderName } : {})
        })
      })
    )
  }

  const reopen = (session: Session) =>
    openWith(`Abriendo sesión en ${session.hostLabel}…`, (browserPublicKey) =>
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
                  {host.privateFolders ? (
                  <select
                    aria-label={`Acceso en ${host.label}`}
                    value={privateMode[host.machineId] ? 'private' : 'projects'}
                    onChange={(event) =>
                      setPrivateMode((current) => ({
                        ...current,
                        [host.machineId]: event.target.value === 'private'
                      }))
                    }
                  >
                    <option value="projects">Proyectos</option>
                    <option value="private">Carpeta privada</option>
                  </select>
                  ) : null}
                  {host.privateFolders && privateMode[host.machineId] ? (

                    <input
                      type="text"
                      maxLength={48}
                      placeholder="Nombre de la persona"
                      aria-label={`Nombre para la carpeta privada en ${host.label}`}
                      value={folderName[host.machineId] ?? ''}
                      onChange={(event) =>
                        setFolderName((current) => ({ ...current, [host.machineId]: event.target.value }))
                      }
                    />
                  ) : null}
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void start(host)}
                  >
                    Encender
                  </button>
                  {host.privateFolders && privateMode[host.machineId] ? (
                    <span className="row-meta muted">
                      Tendrá una carpeta nueva en este host, con terminal y agentes, sin proyectos. No es
                      aislamiento: desde la terminal puede llegar al equipo con los permisos de tu usuario.
                    </span>
                  ) : null}
                  <span className="row-meta muted">
                    Para compartirla con otras personas, enciéndela en Topo → Ajustes → Entornos remotos → Topo Cloud y usa «Copiar link»: entra directo a Topo, sin cuenta. Ahí también escoges espejo, repos visibles o una carpeta privada para esa persona.
                  </span>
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
                  {session.privateFolderName ? ` · Carpeta privada de ${session.privateFolderName}` : ''}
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
