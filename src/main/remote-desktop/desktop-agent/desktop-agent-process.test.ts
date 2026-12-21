import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { describe, expect, it, vi } from 'vitest'
import {
  openDesktopAgent,
  parseListening,
  runDesktopAgentCommand,
  type DesktopAgentSpawner
} from './desktop-agent-process'

class FakeChild extends EventEmitter {
  stdin = new PassThrough()
  stdout = new PassThrough()
  exitCode: number | null = null
  kill = vi.fn()
}

function fakeSpawn(child: FakeChild) {
  const spawnAgent = vi.fn(() => child)
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: callers only touch the stdio and events FakeChild provides.
  return spawnAgent as unknown as DesktopAgentSpawner & typeof spawnAgent
}

describe('parseListening', () => {
  it('reads the agent’s port, session token and mode', () => {
    expect(
      parseListening('{"type":"listening","port":5,"token":"abcdef","mode":"system"}')
    ).toEqual({ port: 5, auth: { kind: 'token', token: 'abcdef' }, mode: 'system', monitors: [] })
  })

  it('reads the host’s monitors and drops a malformed list', () => {
    const monitor = { x: 1920, y: 0, width: 1920, height: 1080, primary: false }
    expect(
      parseListening(
        JSON.stringify({ type: 'listening', port: 5, token: 't', monitors: [monitor] })
      ).monitors
    ).toEqual([monitor])
    expect(
      parseListening('{"type":"listening","port":5,"token":"t","monitors":[{"x":"0"}]}').monitors
    ).toEqual([])
  })

  it('still reads the VNC password of agents before 0.2.0', () => {
    expect(parseListening('{"type":"listening","port":5,"password":"abcdefgh"}')).toEqual({
      port: 5,
      auth: { kind: 'password', password: 'abcdefgh' },
      mode: 'user',
      monitors: []
    })
  })

  it('surfaces the agent’s own error message', () => {
    expect(() =>
      parseListening('{"type":"error","message":"Wayland sessions are not supported yet"}')
    ).toThrow('Wayland sessions are not supported yet')
  })

  it('rejects anything else', () => {
    expect(() => parseListening('not json')).toThrow('unreadable')
    expect(() => parseListening('{"type":"listening","port":"5"}')).toThrow('unreadable')
  })
})

describe('openDesktopAgent', () => {
  it('resolves once the agent listens, and closing ends its stdin', async () => {
    const child = new FakeChild()
    const spawnAgent = fakeSpawn(child)
    const opening = openDesktopAgent('/bin/agent', undefined, spawnAgent)
    child.stdout.write('{"type":"listening","port":4242,"token":"tk","mode":"user"}\n')
    const lease = await opening
    expect(spawnAgent).toHaveBeenCalledWith(
      expect.objectContaining({ program: '/bin/agent', args: ['open'] })
    )
    expect(lease).toMatchObject({ port: 4242, auth: { kind: 'token', token: 'tk' }, mode: 'user' })

    const written: string[] = []
    child.stdin.on('data', (chunk: Buffer) => written.push(chunk.toString()))
    lease.setView(1)
    lease.setView(null)
    lease.setFit({ width: 1170, height: 2532 })
    lease.setFit(null)
    await vi.waitFor(() =>
      expect(written.join('')).toBe('view 1\nview all\nfit 1170 2532\nfit off\n')
    )

    const ended = vi.fn()
    child.stdin.on('finish', ended)
    lease.close()
    await vi.waitFor(() => expect(ended).toHaveBeenCalled())
  })

  it('rejects when the agent exits before listening', async () => {
    const child = new FakeChild()
    const opening = openDesktopAgent('/bin/agent', undefined, fakeSpawn(child))
    child.emit('close', 1)
    await expect(opening).rejects.toThrow('exited before it was ready')
  })

  it('rejects when the caller aborts', async () => {
    const child = new FakeChild()
    const controller = new AbortController()
    const opening = openDesktopAgent('/bin/agent', controller.signal, fakeSpawn(child))
    controller.abort()
    await expect(opening).rejects.toThrow('aborted')
  })
})

describe('runDesktopAgentCommand', () => {
  it('returns the reply object and throws agent errors', async () => {
    const ok = new FakeChild()
    const status = runDesktopAgentCommand('/bin/agent', 'service-status', fakeSpawn(ok))
    ok.stdout.write('{"installed":true,"running":false}\n')
    await expect(status).resolves.toEqual({ installed: true, running: false })

    const failing = new FakeChild()
    const install = runDesktopAgentCommand(
      '/bin/agent',
      'install-service-elevated',
      fakeSpawn(failing)
    )
    failing.stdout.write('{"type":"error","message":"cancelled"}\n')
    await expect(install).rejects.toThrow('cancelled')
  })
})
