import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import type { ChildProcess } from 'node:child_process'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ControllerShortcut } from './controller-shortcut'

vi.mock('../../remote-desktop/desktop-agent/desktop-agent-process', () => ({
  findDesktopAgentBinary: () => Promise.resolve(null)
}))

const openAgent = () =>
  Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough() })

let agents: ReturnType<typeof openAgent>[]
let presses: (() => boolean)[]
let shortcut: ControllerShortcut

beforeEach(() => {
  agents = []
  presses = []
  shortcut = new ControllerShortcut((isHeld) => presses.push(isHeld), {
    findBinary: () => Promise.resolve('agent'),
    spawnAgent: () => {
      const agent = openAgent()
      agents.push(agent)
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the shortcut reads only the members faked above.
      return agent as unknown as ChildProcess
    }
  })
})

async function press(...buttons: string[]): Promise<void> {
  await vi.waitFor(() => expect(agents).not.toEqual([]))
  agents.at(-1)?.stdout.write(`${JSON.stringify({ type: 'buttons', buttons })}\n`)
  await new Promise(setImmediate)
}

describe('ControllerShortcut', () => {
  it('fires once when the whole combination is down, and knows when it is let go', async () => {
    shortcut.sync(['y1', 'y2'])
    await press('y1')
    expect(presses).toHaveLength(0)
    await press('y1', 'y2')
    await press('a', 'y1', 'y2')
    expect(presses).toHaveLength(1)
    expect(presses[0]?.()).toBe(true)
    await press('y2')
    expect(presses[0]?.()).toBe(false)
    await press('y1', 'y2')
    expect(presses).toHaveLength(2)
  })

  it('captures every button pressed until all are up, without dictating', async () => {
    shortcut.sync(['a'])
    await press('a')
    presses = []
    const captured = shortcut.capture()
    await press()
    await press('lb')
    await press('lb', 'a')
    await press('a')
    await press()
    expect(await captured).toEqual(['lb', 'a'])
    expect(presses).toHaveLength(0)
  })

  it('stops the agent when nothing needs it', async () => {
    const captured = shortcut.capture()
    await press()
    shortcut.cancelCapture()
    expect(await captured).toBeNull()
    expect(agents[0]?.stdin.writableEnded).toBe(true)
  })

  it('lets go when the controller reader dies', async () => {
    shortcut.sync(['y1'])
    await press('y1')
    agents[0]?.emit('close')
    expect(presses[0]?.()).toBe(false)
    shortcut.release()
  })
})
