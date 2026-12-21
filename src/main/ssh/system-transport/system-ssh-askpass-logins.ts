import { randomBytes, timingSafeEqual } from 'node:crypto'
import type { Socket } from 'node:net'
import { SystemSshAskpassAnswerMemory } from './system-ssh-askpass-answer-memory'
import type { KillCancelledSsh, SystemSshLogin } from './system-ssh-login-process'

export function askpassTokensEqual(expected: Buffer, candidate: unknown): boolean {
  if (typeof candidate !== 'string') {
    return false
  }
  const actual = Buffer.from(candidate, 'utf8')
  return actual.length === expected.length && timingSafeEqual(expected, actual)
}

/** What the bridge needs from the ssh behind a question. */
type AskingLogin = {
  /** Aborts once that ssh has exited. */
  gone: AbortSignal
  sockets: Set<Socket>
  whilePresent: <T>(work: Promise<T>) => Promise<T | null>
  killCancelled: () => Promise<void>
  recall: (prompt: string) => string | undefined
  noteAnswer: (prompt: string, answer: string) => void
}

function untilAborted<T>(work: Promise<T>, signal: AbortSignal): Promise<T | null> {
  const { promise, resolve } = Promise.withResolvers<null>()
  const stop = (): void => resolve(null)
  signal.addEventListener('abort', stop, { once: true })
  if (signal.aborted) {
    stop()
  }
  return Promise.race([work, promise]).finally(() => signal.removeEventListener('abort', stop))
}

/** The running ssh processes of one connection, each known by its own token. */
export class SystemSshAskpassLogins {
  private readonly active = new Map<AskingLogin, { token: Buffer; leave: () => void }>()
  private readonly memory: SystemSshAskpassAnswerMemory | null
  private disposed = false

  constructor(rememberAnswers: boolean) {
    this.memory = rememberAnswers ? new SystemSshAskpassAnswerMemory() : null
  }

  begin(killCancelled?: KillCancelledSsh): SystemSshLogin {
    const token = randomBytes(32).toString('hex')
    const presence = new AbortController()
    const memory = this.memory
    const answers = memory?.beginLogin()
    const login: AskingLogin = {
      gone: presence.signal,
      sockets: new Set(),
      whilePresent: (work) => untilAborted(work, presence.signal),
      killCancelled: async () => void (await killCancelled?.().catch(() => undefined)),
      recall: (prompt) => answers && memory?.recall(answers, prompt),
      noteAnswer: (prompt, answer) => answers && memory?.noteAnswer(answers, prompt, answer)
    }
    const leave = (): void => {
      presence.abort()
      for (const socket of login.sockets) {
        socket.destroy()
      }
    }
    if (!this.disposed) {
      this.active.set(login, { token: Buffer.from(token, 'utf8'), leave })
    }
    return {
      env: { TOPO_SSH_ASKPASS_TOKEN: token },
      finish: (code) => {
        if (!this.active.delete(login)) {
          return
        }
        if (answers) {
          memory?.finishLogin(answers, code)
        }
        leave()
      }
    }
  }

  find(token: unknown): AskingLogin | undefined {
    for (const [login, { token: expected }] of this.active) {
      if (askpassTokensEqual(expected, token)) {
        return login
      }
    }
    return undefined
  }

  forgetAnswers(): void {
    this.memory?.forget()
  }

  dispose(): void {
    this.disposed = true
    this.forgetAnswers()
    for (const { leave } of this.active.values()) {
      leave()
    }
    this.active.clear()
  }
}
