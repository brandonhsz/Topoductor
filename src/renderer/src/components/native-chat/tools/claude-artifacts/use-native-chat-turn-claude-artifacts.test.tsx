// @vitest-environment happy-dom

import { renderHook } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import type { NativeChatMessage } from '../../../../../../shared/native-chat/native-chat-types'
import { useNativeChatTurnClaudeArtifacts } from './use-native-chat-turn-claude-artifacts'

const URL = 'https://claude.ai/artifact/5BLZHbn4X7qqgDZVKeZrDi'

function publish(id: string, timestamp: number, version: number): NativeChatMessage {
  return {
    id,
    role: 'assistant',
    timestamp,
    source: 'transcript',
    blocks: [
      { type: 'tool-call', name: 'Artifact', input: { file_path: '/a.html' }, callId: id },
      {
        type: 'tool-result',
        output: `Published /a.html at ${URL} (Version ${version}, version id v${version})`,
        callId: id
      }
    ]
  }
}

describe('useNativeChatTurnClaudeArtifacts', () => {
  it('finds nothing before the turns are known', () => {
    const { result } = renderHook(() => useNativeChatTurnClaudeArtifacts(null, []))
    expect(result.current.byTurn.size).toBe(0)
  })

  it("counts a subagent's publish in the turn that owns it", () => {
    const turns = {
      messages: [publish('m1', 1, 1)],
      turnKeys: ['t1'],
      liveTurnKey: undefined
    }
    const subagentRows = [{ message: publish('s1', 2, 2), turnKey: 't2' }]
    const { result } = renderHook(() => useNativeChatTurnClaudeArtifacts(turns, subagentRows))
    expect(result.current.byTurn.get('t1')?.[0]).toMatchObject({
      role: 'card',
      artifact: { latest: { versionNumber: 2 } }
    })
    expect(result.current.byTurn.get('t2')?.[0]?.role).toBe('update')
  })

  it('keeps the same answer while its inputs are unchanged', () => {
    const turns = { messages: [publish('m1', 1, 1)], turnKeys: ['t1'], liveTurnKey: undefined }
    const rows: never[] = []
    const { result, rerender } = renderHook(() => useNativeChatTurnClaudeArtifacts(turns, rows))
    const first = result.current
    rerender()
    expect(result.current).toBe(first)
  })
})
