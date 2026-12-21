import { randomBytes } from 'node:crypto'
import { chmod, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createServer, type Server, type Socket } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { windowsCliLauncherPath } from '../../windows/windows-cli-launcher-path'
import type { SshCredentialKind } from '../connection/ssh-connection-callbacks'
import { askpassTokensEqual, SystemSshAskpassLogins } from './system-ssh-askpass-logins'
import { parseAskpassRequest, writeJsonReply } from './system-ssh-askpass-wire'
import { registerSystemSshLogins } from './system-ssh-login-process'
import {
  ASKPASS_CLIENT_SCRIPT,
  classifySystemSshAskpassPrompt,
  MAX_ASKPASS_REQUEST_BYTES,
  POSIX_ASKPASS_WRAPPER
} from './system-ssh-askpass-prompt'
import { windowsAskpassProgramEnv } from './windows-askpass-program-env'

export {
  classifySystemSshAskpassPrompt,
  type SystemSshAskpassClassification
} from './system-ssh-askpass-prompt'

const MAX_SYSTEM_SSH_ASKPASS_PROMPTS_PER_WINDOW = 8
const PROMPT_WINDOW_MS = 60_000
const MAX_ACTIVE_ASKPASS_SOCKETS = 16
const ASKPASS_PREAUTH_TIMEOUT_MS = 10_000

export type SystemSshAskpassProbeHooks = {
  onInteractionStart?: () => void
  onInteractionComplete?: () => void
}

export type SystemSshAskpassBridge = {
  env: NodeJS.ProcessEnv
  /** Arm per-probe timeout hooks and reset probe cancellation/budget before spawning a probe. */
  beginProbe: (hooks?: SystemSshAskpassProbeHooks) => void
  /** Detach probe hooks once connected so subsequent commands keep askpass without touching settled timers. */
  markConnected: () => void
  wasCancelled: () => boolean
  dispose: () => Promise<void>
}

export type CreateSystemSshAskpassBridgeOptions = {
  fallbackHostDetail: string
  requestCredential: (
    kind: SshCredentialKind,
    detail: string,
    echo?: boolean,
    /** Aborts when the ssh that asked is gone. */
    askerGone?: AbortSignal
  ) => Promise<string | null | undefined>
  onInteractionStart?: () => void
  onInteractionComplete?: () => void
  execPath?: string
  platform?: NodeJS.Platform
  windowsLauncherPath?: string | null
  /** Windows only, where no shared connection spares later commands the same question. */
  rememberAnswers?: boolean
}

/** Ephemeral loopback SSH_ASKPASS bridge so system OpenSSH can prompt through Topo's credential UI; null when Windows has no native launcher. */
export async function createSystemSshAskpassBridge(
  options: CreateSystemSshAskpassBridgeOptions
): Promise<SystemSshAskpassBridge | null> {
  const platform = options.platform ?? process.platform
  const windowsLauncherPath =
    platform !== 'win32'
      ? null
      : options.windowsLauncherPath === undefined
        ? await windowsCliLauncherPath()
        : options.windowsLauncherPath
  const windowsProgramEnv = windowsLauncherPath
    ? windowsAskpassProgramEnv(windowsLauncherPath)
    : null
  if (platform === 'win32' && !windowsProgramEnv) {
    return null
  }
  const execPath = options.execPath ?? process.execPath
  const tempDir = await mkdtemp(join(tmpdir(), 'topo-ssh-askpass-'))
  const cleanupFiles = (): Promise<void> =>
    rm(tempDir, { recursive: true, force: true }).catch(() => undefined)

  const clientScriptPath = join(tempDir, 'askpass-client.cjs')
  const wrapperPath = windowsLauncherPath ?? join(tempDir, 'askpass.sh')
  try {
    await chmod(tempDir, 0o700)
    await writeFile(clientScriptPath, ASKPASS_CLIENT_SCRIPT, { encoding: 'utf8', mode: 0o600 })
    await chmod(clientScriptPath, 0o600)
    if (!windowsLauncherPath) {
      await writeFile(wrapperPath, POSIX_ASKPASS_WRAPPER, { encoding: 'utf8', mode: 0o700 })
      await chmod(wrapperPath, 0o700)
    }
  } catch (err) {
    await cleanupFiles()
    throw err
  }

  const token = randomBytes(32).toString('hex')
  const expectedToken = Buffer.from(token, 'utf8')
  const activeSockets = new Set<Socket>()
  let inProbe = true
  let probeHooks: SystemSshAskpassProbeHooks = {
    onInteractionStart: options.onInteractionStart,
    onInteractionComplete: options.onInteractionComplete
  }
  let probePromptCount = 0
  let recentPromptTimestamps: number[] = []
  let cancelled = false
  let disposed = false
  let disposePromise: Promise<void> | null = null
  let promptQueue: Promise<void> = Promise.resolve()
  const logins = new SystemSshAskpassLogins(options.rememberAnswers === true)

  const admitPromptBudget = (): boolean => {
    if (cancelled) {
      return false
    }
    if (inProbe) {
      if (probePromptCount >= MAX_SYSTEM_SSH_ASKPASS_PROMPTS_PER_WINDOW) {
        return false
      }
      probePromptCount += 1
      return true
    }
    const now = Date.now()
    recentPromptTimestamps = recentPromptTimestamps.filter((ts) => now - ts < PROMPT_WINDOW_MS)
    if (recentPromptTimestamps.length >= MAX_SYSTEM_SSH_ASKPASS_PROMPTS_PER_WINDOW) {
      return false
    }
    recentPromptTimestamps.push(now)
    return true
  }

  const handleRequest = async (socket: Socket, rawLine: string): Promise<void> => {
    const request = parseAskpassRequest(rawLine)
    const login = logins.find(request?.token)
    if (!request || !(login || askpassTokensEqual(expectedToken, request.token))) {
      socket.destroy()
      return
    }
    login?.sockets.add(socket)
    const { prompt, promptType } = request
    const classification = classifySystemSshAskpassPrompt(
      prompt,
      promptType,
      options.fallbackHostDetail
    )
    if (classification.action === 'refuse') {
      writeJsonReply(socket, { ok: false })
      return
    }
    if (classification.action === 'notify-presence') {
      if (disposed || cancelled) {
        writeJsonReply(socket, { ok: false })
        return
      }
      probeHooks.onInteractionStart?.()
      writeJsonReply(socket, { ok: true, value: '' })
      return
    }
    const remembered = login?.recall(prompt)
    if (!disposed && remembered !== undefined) {
      writeJsonReply(socket, { ok: true, value: remembered })
      return
    }
    if (disposed) {
      writeJsonReply(socket, { ok: false })
      return
    }
    // Without an answer ssh would go on to send empty passwords.
    const refuseAnswer = async (): Promise<void> => {
      await login?.killCancelled()
      writeJsonReply(socket, { ok: false })
    }
    if (!admitPromptBudget()) {
      if (!cancelled) {
        console.warn('[ssh] Too many SSH questions in a minute; refused one without asking')
      }
      await refuseAnswer()
      return
    }
    probeHooks.onInteractionStart?.()
    let answer: string | null | undefined
    try {
      const { kind, detail, echo } = classification
      answer = login
        ? await login.whilePresent(options.requestCredential(kind, detail, echo, login.gone))
        : await options.requestCredential(kind, detail, echo)
    } catch {
      await refuseAnswer()
      return
    }
    if (disposed || login?.gone.aborted) {
      writeJsonReply(socket, { ok: false })
      return
    }
    if (answer === null) {
      cancelled = true
      logins.forgetAnswers()
    }
    if (typeof answer !== 'string') {
      await refuseAnswer()
      return
    }
    probeHooks.onInteractionComplete?.()
    // Strip newlines: OpenSSH reads one line per askpass invocation.
    const value = answer.replace(/[\r\n]+/g, '')
    login?.noteAnswer(prompt, value)
    writeJsonReply(socket, { ok: true, value })
  }

  const server: Server = createServer((socket) => {
    if (disposed || activeSockets.size >= MAX_ACTIVE_ASKPASS_SOCKETS) {
      socket.destroy()
      return
    }
    activeSockets.add(socket)
    socket.setTimeout(ASKPASS_PREAUTH_TIMEOUT_MS, () => socket.destroy())
    socket.on('close', () => activeSockets.delete(socket))
    socket.on('error', () => activeSockets.delete(socket))

    let buffer = ''
    let received = false
    const onData = (chunk: Buffer): void => {
      if (received) {
        return
      }
      buffer += chunk.toString('utf8')
      if (Buffer.byteLength(buffer, 'utf8') > MAX_ASKPASS_REQUEST_BYTES) {
        socket.destroy()
        return
      }
      const newlineIndex = buffer.indexOf('\n')
      if (newlineIndex === -1) {
        return
      }
      received = true
      socket.setTimeout(0)
      socket.off('data', onData)
      const line = buffer.slice(0, newlineIndex)
      promptQueue = promptQueue
        .then(() => handleRequest(socket, line))
        .catch(() => writeJsonReply(socket, { ok: false }))
    }
    socket.on('data', onData)
  })

  let port: number
  try {
    port = await new Promise<number>((resolve, reject) => {
      const onError = (err: Error): void => reject(err)
      server.once('error', onError)
      server.listen(0, '127.0.0.1', () => {
        server.off('error', onError)
        const address = server.address()
        if (!address || typeof address === 'string') {
          reject(new Error('Failed to bind SSH askpass loopback server'))
          return
        }
        resolve(address.port)
      })
    })
  } catch (err) {
    try {
      server.close()
    } catch {
      // Server may not have opened.
    }
    await cleanupFiles()
    throw err
  }
  server.unref()

  const dispose = (): Promise<void> => {
    if (disposePromise) {
      return disposePromise
    }
    disposed = true
    probeHooks = {}
    for (const socket of activeSockets) {
      socket.destroy()
    }
    activeSockets.clear()
    logins.dispose()
    try {
      server.close()
    } catch {
      // Server may already be closed.
    }
    disposePromise = cleanupFiles()
    return disposePromise
  }

  // OpenSSH 8.4+ (FIDO2 -sk support) honours SSH_ASKPASS_REQUIRE=force without needing a fake DISPLAY.
  const env: NodeJS.ProcessEnv = {
    ...(windowsProgramEnv ?? { SSH_ASKPASS: wrapperPath }),
    SSH_ASKPASS_REQUIRE: 'force',
    TOPO_SSH_ASKPASS_PORT: String(port),
    TOPO_SSH_ASKPASS_TOKEN: token,
    TOPO_SSH_ASKPASS_EXEC: execPath,
    TOPO_SSH_ASKPASS_SCRIPT: clientScriptPath
  }

  // Killing ssh on Windows leaves its askpass child waiting; a login per ssh lets its exit end that wait.
  if (windowsLauncherPath) {
    registerSystemSshLogins(env, (killCancelled) => logins.begin(killCancelled))
  }

  return {
    env,
    beginProbe: (hooks = {}) => {
      inProbe = true
      probePromptCount = 0
      cancelled = false
      logins.forgetAnswers()
      probeHooks = hooks
    },
    markConnected: () => {
      inProbe = false
      cancelled = false
      probeHooks = {}
      recentPromptTimestamps = []
    },
    wasCancelled: () => cancelled,
    dispose
  }
}
