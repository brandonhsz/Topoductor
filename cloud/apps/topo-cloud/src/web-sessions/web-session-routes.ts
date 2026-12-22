import { setTimeout as sleep } from 'node:timers/promises'
import { z } from 'zod'
import { requireMachineBoundCaller as requireHostCaller } from '../auth/machine-bound-caller'
import { MACHINE_ID } from '../auth/desktop-auth-routes'
import { HttpError, readJsonBody } from '../http/json-endpoint'
import { isSameOriginPost } from '../web/web-form-routes'
import { readCookie, resolveWebSession, WEB_SESSION_COOKIE } from '../web/web-sessions'
import {
  createSession,
  effectiveState,
  findSession,
  HOST_WITHOUT_PRIVATE_FOLDERS,
  isLive,
  leaseCommands,
  listSessions,
  openCommand,
  readCommand,
  recordResults,
  stopSession,
  WEB_SESSION_LIVE_LIMIT
} from './web-session-store'
import {
  adoptHostSessions,
  findHost,
  listHosts,
  requirePrivateFolderHost,
  touchHost,
  upsertHost
} from './web-session-host-store'
import { HOST_SHARES, recordShareHashes } from './web-session-share'

const SESSION_ID = z.string().min(1).max(128)
const COMMAND_ID = z.string().min(1).max(160)
// Raw uncompressed P-256 point (65 bytes) in unpadded base64url is 87 characters.
const REPO_ID = z.string().min(1).max(300)
const HOST_REPOS = z.array(z.object({ id: REPO_ID, name: z.string().max(200) })).max(200)
const VISIBLE_REPO_IDS = z.array(REPO_ID).max(200)
// The host turns the name into a folder (src/shared/cloud-web-sessions/private-folder-contract.ts).
const PRIVATE_FOLDER_NAME = z
  .string()
  .trim()
  .min(1)
  .max(48)
  .refine(
    (name) => /[a-z0-9]/.test(name.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase()),
    'invalid_private_folder_name'
  )
const BROWSER_PUBLIC_KEY = z.string().regex(/^[A-Za-z0-9_-]{87}$/)
export const WEB_SESSION_TTL_MINUTES = [30, 60, 120, 240, 480, 720] as const

function envMs(value: string | undefined, fallback: number, max: number): number {
  const parsed = value === undefined || value.trim() === '' ? Number.NaN : Number(value)
  return Number.isInteger(parsed) && parsed >= 0 ? Math.min(parsed, max) : fallback
}

const HostPollBody = z.object({
  v: z.literal(1),
  machineId: MACHINE_ID,
  label: z.string().max(200),
  platform: z.string().max(40),
  topoVersion: z.string().max(64),
  webClient: z.boolean(),
  active: z.array(SESSION_ID).max(32),
  repos: HOST_REPOS.optional(),
  privateFolders: z.boolean().optional(),
  startedHere: z
    .array(
      z.object({
        sessionId: SESSION_ID,
        expiresAt: z.number(),
        privateFolderName: PRIVATE_FOLDER_NAME.optional()
      })
    )
    .max(32)
    .optional(),
  shares: HOST_SHARES.optional()
})

/** POST /v1/web-sessions/host/poll: held briefly, like the connector's poll. */
export async function pollHost(request: Request) {
  const body = await readJsonBody(request, HostPollBody, 256 * 1024)
  const caller = await requireHostCaller(request, body.machineId)
  await upsertHost(caller.userId, body)
  if (body.startedHere) {
    await adoptHostSessions(
      caller.userId,
      body.machineId,
      body.startedHere,
      Math.max(...WEB_SESSION_TTL_MINUTES) * 60_000
    )
  }
  await recordShareHashes(caller.userId, body.machineId, body.shares ?? [])
  const holdMs = envMs(process.env.TOPO_WEB_SESSIONS_POLL_HOLD_MS, 8_000, 25_000)
  const pauseMs = envMs(process.env.TOPO_WEB_SESSIONS_POLL_PAUSE_MS, 4_000, 60_000)
  const checkMs = Math.max(50, Math.min(1_000, holdMs || 1_000))
  const started = Date.now()
  let commands = await leaseCommands(caller.userId, body.machineId, body.active, body.privateFolders === true)
  while (commands.length === 0 && !request.signal.aborted) {
    const left = holdMs - (Date.now() - started)
    if (left <= 0) {
      break
    }
    await sleep(Math.min(checkMs, left))
    commands = await leaseCommands(caller.userId, body.machineId, body.active, body.privateFolders === true)
  }
  const serverNow = Date.now()
  await touchHost(caller.userId, body.machineId, serverNow)
  return {
    v: 1,
    serverNow,
    commands,
    ...(commands.length === 0 && pauseMs > 0 ? { pausedForMs: pauseMs } : {})
  }
}

const HostResultsBody = z.object({
  v: z.literal(1),
  machineId: MACHINE_ID,
  results: z
    .array(
      z.discriminatedUnion('ok', [
        z.object({ commandId: COMMAND_ID, ok: z.literal(true), sealedOffer: z.string().min(1).max(16 * 1024) }),
        z.object({ commandId: COMMAND_ID, ok: z.literal(false), error: z.string().max(500) })
      ])
    )
    .max(32),
  sessions: z
    .array(
      z.object({
        sessionId: SESSION_ID,
        state: z.enum(['ready', 'stopped', 'failed']),
        error: z.string().max(500).optional()
      })
    )
    .max(32)
})

/** POST /v1/web-sessions/host/results. */
export async function postHostResults(request: Request) {
  const body = await readJsonBody(request, HostResultsBody, 640 * 1024)
  const caller = await requireHostCaller(request, body.machineId)
  await recordResults(caller.userId, body.machineId, body.results, body.sessions)
  return { v: 1 }
}

/** The signed-in browser; a mutating call must also come from this site. */
export async function requireWebUser(request: Request, mutating: boolean) {
  if (mutating && !isSameOriginPost(request)) {
    throw new HttpError(403, 'forbidden')
  }
  const user = await resolveWebSession(readCookie(request, WEB_SESSION_COOKIE))
  if (!user) {
    throw new HttpError(401, 'signed_out')
  }
  return user
}

async function ownedSession(userId: string, sessionId: string) {
  const session = await findSession(sessionId)
  if (!session || session.userId !== userId) {
    throw new HttpError(404, 'session_not_found')
  }
  return session
}

/** GET /web/sessions. */
export async function listWebSessions(request: Request) {
  const user = await requireWebUser(request, false)
  const hosts = await listHosts(user.id)
  const labels = new Map(hosts.map((host) => [host.machineId, host.label]))
  const sessions = await listSessions(user.id)
  return {
    hosts,
    sessions: sessions.map((session) => ({
      id: session.id,
      machineId: session.machineId,
      hostLabel: labels.get(session.machineId) ?? session.machineId,
      state: session.state,
      privateFolderName: session.privateFolderName,
      createdAt: session.createdAt,
      expiresAt: session.expiresAt,
      error: session.error
    }))
  }
}

const StartBody = z.object({
  machineId: MACHINE_ID,
  ttlMinutes: z.number().refine((value) => (WEB_SESSION_TTL_MINUTES as readonly number[]).includes(value)),
  browserPublicKey: BROWSER_PUBLIC_KEY,
  visibleRepoIds: VISIBLE_REPO_IDS.optional(),
  /** Whoever opens the session works in this person's own folder workspace, shown no projects. */
  privateFolderName: PRIVATE_FOLDER_NAME.optional()
})

/** POST /web/sessions. */
export async function startWebSession(request: Request) {
  const user = await requireWebUser(request, true)
  const body = await readJsonBody(request, StartBody, 128 * 1024)
  const host = await findHost(user.id, body.machineId)
  if (!host) {
    throw new HttpError(404, 'host_unknown')
  }
  if (!host.online) {
    throw new HttpError(409, 'host_offline')
  }
  if (!host.webClient) {
    throw new HttpError(409, 'host_without_web_client')
  }
  const live = (await listSessions(user.id)).filter((session) => isLive(session))
  if (live.length >= WEB_SESSION_LIVE_LIMIT) {
    throw new HttpError(409, 'too_many_sessions')
  }
  if (body.privateFolderName && body.visibleRepoIds) {
    throw new HttpError(400, 'private_folder_or_repos')
  }
  // An older host would drop the name and open the session to its projects.
  if (body.privateFolderName && !host.privateFolders) {
    throw new HttpError(409, HOST_WITHOUT_PRIVATE_FOLDERS)
  }
  return createSession(
    user.id,
    body.machineId,
    body.ttlMinutes * 60_000,
    body.browserPublicKey,
    body.visibleRepoIds ?? null,
    Date.now(),
    body.privateFolderName ?? null
  )
}

const OpenBody = z.object({ browserPublicKey: BROWSER_PUBLIC_KEY })

/** POST /web/sessions/[sessionId]/open. */
export async function openWebSession(request: Request, sessionId: string) {
  const user = await requireWebUser(request, true)
  const body = await readJsonBody(request, OpenBody)
  const session = await ownedSession(user.id, sessionId)
  const state = effectiveState(session)
  if (!isLive(session) || state === 'stopping') {
    throw new HttpError(409, 'session_ended')
  }
  await requirePrivateFolderHost(session)
  return { commandId: await openCommand(session, body.browserPublicKey) }
}

/** POST /web/sessions/[sessionId]/stop. */
export async function stopWebSession(request: Request, sessionId: string) {
  const user = await requireWebUser(request, true)
  const session = await ownedSession(user.id, sessionId)
  if (isLive(session)) {
    const host = await findHost(user.id, session.machineId)
    await stopSession(session, host?.online === true)
  }
  return { ok: true }
}

/** GET /web/sessions/commands/[commandId]. */
export async function readWebSessionCommand(request: Request, commandId: string) {
  const user = await requireWebUser(request, false)
  const command = await readCommand(commandId)
  if (!command || command.userId !== user.id) {
    throw new HttpError(404, 'command_not_found')
  }
  const session = await ownedSession(user.id, command.sessionId)
  const done = command.completedAt !== null
  return {
    state: !done ? 'pending' : command.sealedOffer ? 'done' : 'failed',
    ...(command.sealedOffer ? { sealedOffer: command.sealedOffer } : {}),
    ...(done && !command.sealedOffer ? { error: command.error ?? 'failed' } : {}),
    session: { id: session.id, state: effectiveState(session), expiresAt: session.expiresAt }
  }
}

export const parseSessionId = (value: string): string => {
  const parsed = SESSION_ID.safeParse(value)
  if (!parsed.success) {
    throw new HttpError(404, 'session_not_found')
  }
  return parsed.data
}

export const parseCommandId = (value: string): string => {
  const parsed = COMMAND_ID.safeParse(value)
  if (!parsed.success) {
    throw new HttpError(404, 'command_not_found')
  }
  return parsed.data
}
