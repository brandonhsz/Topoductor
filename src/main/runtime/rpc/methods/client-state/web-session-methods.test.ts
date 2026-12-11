import { afterEach, describe, expect, it } from 'vitest'
import { setCloudWebSessionHost } from '../../../../cloud-web-sessions/cloud-web-session-registry'
import type { RpcContext } from '../../core'
import { WEB_SESSION_METHODS } from './web-session-methods'

const start = WEB_SESSION_METHODS.find((method) => method.name === 'settings.webSessionStart')!

function contextOf(fields: Record<string, unknown>): RpcContext {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the guard reads only caller, callerScope and clientKind.
  return fields as unknown as RpcContext
}

afterEach(() => setCloudWebSessionHost(null))

describe('starting a web session from Topo', () => {
  it('lets only a person at a desktop app open this computer to a browser', async () => {
    const asked: number[] = []
    setCloudWebSessionHost({
      startSession: async (ttlMs) => {
        asked.push(ttlMs)
        return {
          ok: true,
          webClientUrl: 'https://x/#pairing=a',
          deviceId: 'd',
          sessionId: 's',
          expiresAt: 9
        }
      },
      mintLink: async () => ({ ok: false, error: 'session_ended' }),
      stopSession: async () => undefined,
      liveSessions: () => []
    })
    const desktop = contextOf({ caller: { kind: 'desktop' } })
    expect(await start.handler({ ttlMinutes: 60 }, desktop)).toEqual({
      sessionId: 's',
      url: 'https://x/#pairing=a',
      expiresAt: 9
    })
    expect(asked).toEqual([60 * 60_000])
    for (const refused of [
      contextOf({ caller: { kind: 'cli' } }),
      contextOf({}),
      contextOf({
        caller: { kind: 'paired-device' },
        callerScope: { kind: 'runtime-paired', grants: [], browser: true }
      })
    ]) {
      await expect(start.handler({ ttlMinutes: 60 }, refused)).rejects.toThrow(
        'Start web sessions from the Topo desktop app.'
      )
    }
  })
})
