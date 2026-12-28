import type { ChildProcess } from 'node:child_process'
import { createInterface } from 'node:readline'
import { z } from 'zod'
import { spawnProcess } from '@topo/process-host'
import { lazyZodSchema } from '../../../shared/schema/lazy-zod-schema'
import {
  isControllerButton,
  type ControllerButton
} from '../../../shared/speech/dictation/controller-buttons'
import {
  findDesktopAgentBinary,
  type DesktopAgentSpawner
} from '../../remote-desktop/desktop-agent/desktop-agent-process'

const RETRY_MS = 30_000
// Covers a Settings page that went away without canceling.
const CAPTURE_MS = 20_000

const Pressed = lazyZodSchema(() =>
  z.object({ type: z.literal('buttons'), buttons: z.array(z.string()) })
)

type Capture = {
  /** Null until every button was up once, so the press that opened it doesn't count. */
  seen: Set<ControllerButton> | null
  settle: (combo: ControllerButton[] | null) => void
}

/** A game controller combination that works like the global shortcut. The agent runs only while one is set. */
export class ControllerShortcut {
  private combo: readonly ControllerButton[] = []
  private down: ReadonlySet<ControllerButton> = new Set()
  private comboDown = false
  private capturing: Capture | null = null
  private agent: { close: () => void } | null = null
  private retry: NodeJS.Timeout | null = null

  constructor(
    private readonly onPress: (isHeld: () => boolean) => void,
    private readonly options: {
      findBinary?: () => Promise<string | null>
      spawnAgent?: DesktopAgentSpawner
    } = {}
  ) {}

  sync(combo: readonly unknown[]): void {
    this.combo = combo.filter(isControllerButton)
    this.comboDown = this.isComboDown()
    this.runWhileNeeded()
  }

  /** Every button pressed until all are let go; null if canceled. */
  capture(): Promise<ControllerButton[] | null> {
    this.cancelCapture()
    return new Promise((resolve) => {
      const timer = setTimeout(() => this.cancelCapture(), CAPTURE_MS)
      const settle = (combo: ControllerButton[] | null): void => {
        clearTimeout(timer)
        this.capturing = null
        resolve(combo)
        this.runWhileNeeded()
      }
      this.capturing = { seen: this.agent && this.down.size === 0 ? new Set() : null, settle }
      this.runWhileNeeded()
    })
  }

  cancelCapture(): void {
    this.capturing?.settle(null)
  }

  release(): void {
    this.cancelCapture()
    this.sync([])
  }

  private isComboDown(): boolean {
    return this.combo.length > 0 && this.combo.every((button) => this.down.has(button))
  }

  private update(down: ReadonlySet<ControllerButton>): void {
    this.down = down
    const wasDown = this.comboDown
    this.comboDown = this.isComboDown()
    const { capturing } = this
    if (!capturing) {
      if (this.comboDown && !wasDown) {
        this.onPress(() => this.comboDown)
      }
      return
    }
    if (down.size > 0) {
      for (const button of down) {
        capturing.seen?.add(button)
      }
    } else if (capturing.seen?.size) {
      capturing.settle([...capturing.seen])
    } else {
      capturing.seen = new Set()
    }
  }

  private runWhileNeeded(): void {
    const needed = this.combo.length > 0 || this.capturing !== null
    if (!needed) {
      if (this.retry) {
        clearTimeout(this.retry)
        this.retry = null
      }
      this.agent?.close()
    } else if (!this.agent) {
      this.start()
    }
  }

  private start(): void {
    if (this.retry) {
      clearTimeout(this.retry)
      this.retry = null
    }
    let child: ChildProcess | null = null
    const agent = {
      close: (): void => {
        if (this.agent !== agent) {
          return
        }
        this.agent = null
        this.update(new Set())
        // stdin EOF ends it.
        child?.stdin?.end()
      }
    }
    this.agent = agent
    const ended = (): void => {
      if (this.agent === agent) {
        agent.close()
        this.retry = setTimeout(() => {
          this.retry = null
          this.runWhileNeeded()
        }, RETRY_MS)
        this.retry.unref()
      }
    }
    void (async () => {
      const binary = await (this.options.findBinary ?? findDesktopAgentBinary)()
      if (this.agent !== agent) {
        return
      }
      if (!binary) {
        ended()
        return
      }
      child = (this.options.spawnAgent ?? spawnProcess)({
        program: binary,
        args: ['controller'],
        stdio: ['pipe', 'pipe', 'ignore']
      })
      child.once('close', ended)
      child.once('error', ended)
      child.stdin?.on('error', ended)
      if (child.stdout) {
        createInterface({ input: child.stdout }).on('line', (line) => {
          const buttons = parsePressed(line)
          if (buttons && this.agent === agent) {
            this.update(buttons)
          }
        })
      }
    })().catch(ended)
  }
}

function parsePressed(line: string): Set<ControllerButton> | null {
  try {
    return new Set(Pressed.parse(JSON.parse(line)).buttons.filter(isControllerButton))
  } catch {
    return null
  }
}
