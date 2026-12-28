import type { ChildProcess } from 'node:child_process'
import { createInterface } from 'node:readline'
import { z } from 'zod'
import { spawnProcess } from '@topo/process-host'
import { lazyZodSchema } from '../../../shared/schema/lazy-zod-schema'
import {
  SYSTEM_DICTATION_REFUSALS,
  type SystemDictationApp,
  type SystemDictationRefusal
} from '../../../shared/speech/dictation/system-dictation-types'
import {
  findDesktopAgentBinary,
  type DesktopAgentSpawner
} from '../../remote-desktop/desktop-agent/desktop-agent-process'

// A Wayland desktop may be showing its consent prompt, so opening waits far longer than typing.
const BEGIN_TIMEOUT_MS = 120_000
const TYPE_TIMEOUT_MS = 15_000

const Reply = lazyZodSchema(() =>
  z.discriminatedUnion('type', [
    z.object({
      type: z.literal('began'),
      restoreToken: z.string().nullish(),
      app: z.object({ name: z.string(), title: z.string() }).nullish()
    }),
    z.object({ type: z.literal('typed') }),
    z.object({ type: z.literal('held'), held: z.boolean().nullable() }),
    z.object({
      type: z.literal('refused'),
      reason: z.enum(SYSTEM_DICTATION_REFUSALS).catch('failed')
    })
  ])
)
type Reply = z.infer<typeof Reply>

export type FocusedAppTypist = {
  /** Types into the window that had focus when this typist opened; null once typed. */
  type: (text: string) => Promise<SystemDictationRefusal | null>
  /** Whether the shortcut's modifiers are still down; null where the platform hides it. */
  shortcutHeld: () => Promise<boolean | null>
  close: () => void
}

export type OpenedTypist =
  | { typist: FocusedAppTypist; app: SystemDictationApp | null; restoreToken: string | null }
  | { refusal: SystemDictationRefusal }

/** Holds on to the focused window until closed, so text never lands in another one. */
export async function openFocusedAppTypist(
  restoreToken: string | null,
  options: {
    findBinary?: () => Promise<string | null>
    spawnAgent?: DesktopAgentSpawner
  } = {}
): Promise<OpenedTypist> {
  const binary = await (options.findBinary ?? findDesktopAgentBinary)()
  if (!binary) {
    return { refusal: 'unsupported' }
  }
  const child = (options.spawnAgent ?? spawnProcess)({
    program: binary,
    args: ['type'],
    stdio: ['pipe', 'pipe', 'ignore']
  })
  const agent = createLineAgent(child)
  const began = await agent.ask({ op: 'begin', restoreToken }, BEGIN_TIMEOUT_MS)
  if (began?.type !== 'began') {
    agent.close()
    return { refusal: began?.type === 'refused' ? began.reason : 'failed' }
  }
  return {
    app: began.app ?? null,
    restoreToken: began.restoreToken ?? null,
    typist: {
      type: async (text) => {
        const reply = await agent.ask({ op: 'type', text }, TYPE_TIMEOUT_MS)
        return reply?.type === 'typed' ? null : reply?.type === 'refused' ? reply.reason : 'failed'
      },
      shortcutHeld: async () => {
        const reply = await agent.ask({ op: 'held' }, TYPE_TIMEOUT_MS)
        return reply?.type === 'held' ? reply.held : null
      },
      close: agent.close
    }
  }
}

/** The agent answers in order, one line per request; null means it died, stalled or made no sense. */
function createLineAgent(child: ChildProcess): {
  ask: (request: object, timeoutMs: number) => Promise<Reply | null>
  close: () => void
} {
  const waiting: ((reply: Reply | null) => void)[] = []
  let ended = false
  const end = (): void => {
    ended = true
    for (const settle of waiting.splice(0)) {
      settle(null)
    }
  }
  const close = (): void => {
    end()
    child.stdin?.end()
    // stdin EOF ends the agent, once it has put back the user's clipboard; this only covers a wedged one.
    setTimeout(() => child.exitCode === null && child.kill(), 5_000).unref()
  }
  child.once('close', end)
  child.once('error', end)
  // A write racing the agent's exit must not crash main; 'close' settles the request.
  child.stdin?.on('error', end)
  if (child.stdout) {
    createInterface({ input: child.stdout }).on('line', (line) => waiting.shift()?.(parse(line)))
  }
  return {
    ask: (request, timeoutMs) =>
      new Promise((resolve) => {
        if (ended || !child.stdin) {
          resolve(null)
          return
        }
        // Replies are matched by order, so one that never came makes every later one ambiguous.
        const timer = setTimeout(close, timeoutMs)
        waiting.push((reply) => {
          clearTimeout(timer)
          resolve(reply)
        })
        child.stdin.write(`${JSON.stringify(request)}\n`)
      }),
    close
  }
}

function parse(line: string): Reply | null {
  try {
    return Reply.parse(JSON.parse(line))
  } catch {
    return null
  }
}
