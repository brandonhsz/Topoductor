import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import type { ChildProcess } from 'node:child_process'
import { describe, expect, it, vi } from 'vitest'
import { openFocusedAppTypist } from './focused-app-typist'

vi.mock('../../remote-desktop/desktop-agent/desktop-agent-process', () => ({
  findDesktopAgentBinary: () => Promise.resolve(null)
}))

function fakeAgent(replies: object[]) {
  const requests: unknown[] = []
  const child = Object.assign(new EventEmitter(), {
    stdin: new PassThrough(),
    stdout: new PassThrough(),
    exitCode: 0,
    kill: vi.fn()
  })
  child.stdin.on('data', (data: Buffer) => {
    requests.push(JSON.parse(data.toString()))
    const reply = replies.shift()
    if (reply) {
      child.stdout.write(`${JSON.stringify(reply)}\n`)
    } else {
      child.emit('close')
    }
  })
  return {
    requests,
    options: {
      findBinary: () => Promise.resolve('agent'),
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the typist reads only the members faked above.
      spawnAgent: () => child as unknown as ChildProcess
    }
  }
}

describe('openFocusedAppTypist', () => {
  it('opens on the focused app, types, and reports why text was refused', async () => {
    const agent = fakeAgent([
      { type: 'began', restoreToken: 'next', app: { name: 'chrome', title: 'Gmail' } },
      { type: 'held', held: true },
      { type: 'held', held: null },
      { type: 'typed' },
      { type: 'refused', reason: 'focus-changed' }
    ])
    const opened = await openFocusedAppTypist('saved', agent.options)
    if ('refusal' in opened) {
      throw new Error(opened.refusal)
    }
    expect(opened.restoreToken).toBe('next')
    expect(opened.app).toEqual({ name: 'chrome', title: 'Gmail' })
    expect(await opened.typist.shortcutHeld()).toBe(true)
    expect(await opened.typist.shortcutHeld()).toBeNull()
    expect(await opened.typist.type('hola')).toBeNull()
    expect(await opened.typist.type(' mundo')).toBe('focus-changed')
    expect(agent.requests).toEqual([
      { op: 'begin', restoreToken: 'saved' },
      { op: 'held' },
      { op: 'held' },
      { op: 'type', text: 'hola' },
      { op: 'type', text: ' mundo' }
    ])
  })

  it('fails, not hangs, when the agent dies mid-dictation', async () => {
    const agent = fakeAgent([{ type: 'began' }])
    const opened = await openFocusedAppTypist(null, agent.options)
    expect('typist' in opened && (await opened.typist.type('hola'))).toBe('failed')
    expect('typist' in opened && (await opened.typist.type('otra'))).toBe('failed')
  })

  it('reports builds without the agent', async () => {
    expect(await openFocusedAppTypist(null, { findBinary: () => Promise.resolve(null) })).toEqual({
      refusal: 'unsupported'
    })
  })
})
