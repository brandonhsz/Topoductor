import { describe, expect, it } from 'vitest'
import type { NativeChatMessage } from '../native-chat-types'
import { nativeChatTurnClaudeArtifacts } from './native-chat-claude-artifacts'

const PAGE_URL = 'https://claude.ai/artifact/5BLZHbn4X7qqgDZVKeZrDi'
const CODE_URL = 'https://claude.ai/code/artifact/FPwQRzviTAZHuQHWBJ7tvR'

let nextId = 0
function said(role: 'user' | 'assistant', text: string): NativeChatMessage {
  nextId += 1
  return {
    id: `p${nextId}`,
    role,
    timestamp: nextId,
    source: 'transcript',
    blocks: [{ type: 'text', text }]
  }
}

function published(): NativeChatMessage {
  nextId += 1
  return {
    id: `p${nextId}`,
    role: 'assistant',
    timestamp: nextId,
    source: 'transcript',
    blocks: [
      { type: 'tool-call', name: 'Artifact', input: { file_path: '/tmp/a.html' }, callId: 'c1' },
      {
        type: 'tool-result',
        output: `Published /tmp/a.html at ${PAGE_URL} (Version 2, version id v2) Icon: "map".`,
        callId: 'c1'
      }
    ]
  }
}

describe('nativeChatTurnClaudeArtifacts with links the user sent', () => {
  it('cards a claude.ai artifact link from a user message in its turn', () => {
    const messages = [said('user', `Mira esto ${CODE_URL} y dime`), said('assistant', 'Ok')]
    const { byTurn } = nativeChatTurnClaudeArtifacts(messages, ['t1', 't1'])
    expect(byTurn.get('t1')).toEqual([
      {
        role: 'card',
        artifact: {
          artifactKey: 'FPwQRzviTAZHuQHWBJ7tvR',
          artifactUrl: CODE_URL,
          title: null,
          typeUrl: null,
          renderMode: 'claude-viewer',
          kind: 'artifact',
          latest: { versionId: null, versionNumber: null },
          publishCount: 0,
          pasted: true
        }
      }
    ])
  })

  it('cards each link once, however often it is sent', () => {
    const messages = [
      said('user', `${PAGE_URL} ${PAGE_URL}`),
      said('user', `again ${PAGE_URL}`),
      said('user', CODE_URL)
    ]
    const { byTurn } = nativeChatTurnClaudeArtifacts(messages, ['t1', 't2', 't2'])
    expect(byTurn.get('t1')?.map((entry) => entry.artifact.artifactKey)).toEqual([
      '5BLZHbn4X7qqgDZVKeZrDi'
    ])
    expect(byTurn.get('t2')?.map((entry) => [entry.role, entry.artifact.artifactKey])).toEqual([
      ['card', 'FPwQRzviTAZHuQHWBJ7tvR']
    ])
  })

  it('leaves links the agent wrote, and links to an artifact the chat already published', () => {
    const messages = [said('assistant', PAGE_URL), published(), said('user', `fix ${PAGE_URL}`)]
    const { byTurn } = nativeChatTurnClaudeArtifacts(messages, ['t1', 't1', 't2'])
    expect(byTurn.get('t1')).toHaveLength(1)
    expect(byTurn.get('t1')?.[0]?.artifact).toMatchObject({
      publishCount: 1,
      renderMode: 'topo-copy'
    })
    expect(byTurn.get('t1')?.[0]?.artifact.pasted).toBeUndefined()
    expect(byTurn.has('t2')).toBe(false)
  })

  it('lets a later publish of a pasted artifact take over its card', () => {
    const messages = [said('user', PAGE_URL), published()]
    const { byTurn } = nativeChatTurnClaudeArtifacts(messages, ['t1', 't2'])
    expect(byTurn.get('t1')?.[0]?.artifact).toMatchObject({
      renderMode: 'topo-copy',
      kind: 'page',
      publishCount: 1,
      latest: { versionId: 'v2', versionNumber: 2 }
    })
    expect(byTurn.get('t2')?.[0]?.role).toBe('update')
  })

  it('ignores look-alike hosts', () => {
    const messages = [
      said('user', 'https://claude.ai.evil.com/artifact/5BLZHbn4X7qqgDZVKeZrDi'),
      said('user', 'xhttps://claude.ai/artifact/5BLZHbn4X7qqgDZVKeZrDi')
    ]
    expect(nativeChatTurnClaudeArtifacts(messages, ['t1', 't1']).byTurn.size).toBe(0)
  })
})
