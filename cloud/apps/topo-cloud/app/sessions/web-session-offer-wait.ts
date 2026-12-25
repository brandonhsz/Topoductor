// Opening a web session from this page: the host seals a pairing link to this tab's key.
import { openSealedOffer } from './web-session-seal'

const COMMAND_POLL_MS = 2_000
// An idle host polls every 60 s unless the wake socket reaches it (web-session-poll-pacing.ts),
// then starts its tunnel.
const COMMAND_WAIT_MS = 150_000

export type CommandState = { state: string; sealedOffer?: string; error?: string }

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
  tunnel_rate_limited: 'Cloudflare está limitando los túneles nuevos desde la red del host. Inténtalo en unos minutos.',
  runtime_listener_unavailable: 'El servidor de Topo en ese host no está escuchando.',
  sealed_offer_invalid: 'No se pudo abrir la respuesta del host.',
  share_not_found: 'Este link ya no sirve. Pide uno nuevo a quien te lo compartió.',
  too_many_opens: 'Se abrió demasiadas veces seguidas. Espera unos minutos.',
  host_without_private_folders: 'Ese host tiene una versión de Topo sin carpetas privadas. Actualízalo primero.',
  private_folder_unavailable: 'El host no pudo crear la carpeta privada. Usa un nombre con letras o números.',
  private_folder_or_repos: 'Elige carpeta privada o repos visibles, no ambos.'
}

export function errorText(code: string): string {
  // Host errors may carry a log tail after the code ("tunnel_unreachable: …").
  const key = code.split(':')[0]?.trim() ?? code
  return ERRORS[key] ?? `No se pudo completar (${code}).`
}

export async function api<T>(path: string, init?: RequestInit): Promise<T> {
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

// Hosts from 1.4.335 write `mirror=` as their Settings choose; older ones get the full mirror.
export function withDefaultMirror(url: string): string {
  return /[#&]mirror=/.test(url) ? url : `${url}&mirror=settings,layout`
}

/** Waits for the host's offer sealed to this tab's key and opens it. */
export async function waitForOffer(
  commandId: string,
  privateKey: CryptoKey,
  read: () => Promise<CommandState>,
  cancelled: () => boolean
): Promise<string> {
  const started = Date.now()
  while (Date.now() - started < COMMAND_WAIT_MS) {
    if (cancelled()) {
      throw new Error('cancelled')
    }
    const command = await read()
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
