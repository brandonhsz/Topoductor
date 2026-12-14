import { describe, expect, it } from 'vitest'
import type { NativeChatMessage } from '../native-chat-types'
import {
  nativeChatTurnClaudeArtifacts,
  type NativeChatClaudeArtifactsCache
} from './native-chat-claude-artifacts'

const PAGE_URL = 'https://claude.ai/artifact/5BLZHbn4X7qqgDZVKeZrDi'
const DESIGN_URL = 'https://claude.ai/artifact/FPwQRzviTAZHuQHWBJ7tvR'
const DESIGN_TYPE = 'https://claude.ai/artifact/QKN21svewxgyPb6SYRqWnd'

function published(version: number, id: string): string {
  return `Published /tmp/address-book.html at ${PAGE_URL} (Version ${version}, version id ${id}) Icon: "map".\n\nLive subscription: none`
}

let nextId = 0
function row(
  calls: { name?: string; input: unknown; output?: string; isError?: boolean; running?: boolean }[]
): NativeChatMessage {
  const id = `m${(nextId += 1)}`
  return {
    id,
    role: 'assistant',
    timestamp: nextId,
    source: 'transcript',
    blocks: calls.flatMap((call, index) => [
      {
        type: 'tool-call' as const,
        name: call.name ?? 'Artifact',
        input: call.input,
        callId: `${id}-${index}`,
        ...(call.running ? { state: 'running' as const } : {})
      },
      ...(call.output === undefined
        ? []
        : [
            {
              type: 'tool-result' as const,
              output: call.output,
              callId: `${id}-${index}`,
              ...(call.isError ? { isError: true } : {})
            }
          ])
    ])
  }
}

function publishPage(version: number, title?: string): NativeChatMessage {
  return row([
    {
      input: { file_path: '/tmp/address-book.html', ...(title ? { title } : {}) },
      output: published(version, `v${version}`)
    }
  ])
}

describe('nativeChatTurnClaudeArtifacts', () => {
  it('places a published page as a card in its turn', () => {
    const messages = [publishPage(1, 'Libreta')]
    const { byTurn } = nativeChatTurnClaudeArtifacts(messages, ['t1'])
    expect(byTurn.get('t1')).toEqual([
      {
        role: 'card',
        artifact: {
          artifactKey: '5BLZHbn4X7qqgDZVKeZrDi',
          artifactUrl: PAGE_URL,
          title: 'Libreta',
          typeUrl: null,
          renderMode: 'topo-copy',
          kind: 'page',
          latest: { versionId: 'v1', versionNumber: 1 },
          publishCount: 1
        }
      }
    ])
  })

  it('keeps one card in the first turn carrying the newest version, and marks later turns', () => {
    const messages = [publishPage(1, 'Libreta'), publishPage(2), publishPage(3)]
    const { byTurn } = nativeChatTurnClaudeArtifacts(messages, ['t1', 't2', 't2'])
    const card = byTurn.get('t1')?.[0]
    expect(card?.role).toBe('card')
    expect(card?.artifact.latest).toEqual({ versionId: 'v3', versionNumber: 3 })
    expect(card?.artifact.publishCount).toBe(3)
    expect(card?.artifact.title).toBe('Libreta')
    expect(byTurn.get('t2')).toEqual([
      { role: 'update', artifact: card?.artifact, version: { versionId: 'v3', versionNumber: 3 } }
    ])
  })

  it('reads a republish in the same turn as one card', () => {
    const messages = [publishPage(1), publishPage(2)]
    const { byTurn } = nativeChatTurnClaudeArtifacts(messages, ['t1', 't1'])
    expect(byTurn.get('t1')).toHaveLength(1)
    expect(byTurn.get('t1')?.[0]?.artifact.latest.versionNumber).toBe(2)
  })

  it('names typed artifacts by the intent their quickstart asked for', () => {
    const messages = [
      row([
        {
          input: { action: 'quickstart', intent: 'design' },
          output: `Start from the Design type ${DESIGN_TYPE} with a design system.`
        },
        {
          input: { type_url: DESIGN_TYPE, title: 'Hidden worktrees' },
          output: `Created a new Artifact at ${DESIGN_URL} (version 1796669995-d6da) from the Artifact type ${DESIGN_TYPE} (release 1).`
        }
      ])
    ]
    const artifact = nativeChatTurnClaudeArtifacts(messages, ['t1']).byTurn.get('t1')?.[0]?.artifact
    expect(artifact).toMatchObject({
      artifactKey: 'FPwQRzviTAZHuQHWBJ7tvR',
      renderMode: 'claude-viewer',
      typeUrl: DESIGN_TYPE,
      kind: 'design'
    })
  })

  it('reads slides and documents, and leaves an unknown type generic', () => {
    const deck = (intent: string): NativeChatMessage[] => [
      row([{ input: { action: 'quickstart', intent }, output: `Use ${DESIGN_TYPE}` }]),
      row([
        {
          input: { type_url: DESIGN_TYPE },
          output: `Created a new Artifact at ${DESIGN_URL} (version 1-a) from the Artifact type ${DESIGN_TYPE}`
        }
      ])
    ]
    const kindOf = (messages: NativeChatMessage[]) =>
      nativeChatTurnClaudeArtifacts(
        messages,
        messages.map(() => 't1')
      ).byTurn.get('t1')?.[0]?.artifact.kind
    expect(kindOf(deck('slides'))).toBe('deck')
    expect(kindOf(deck('document'))).toBe('document')
    expect(kindOf(deck('other'))).toBe('artifact')
    expect(kindOf(deck('design').slice(1))).toBe('artifact')
  })

  it('names a markdown page a document', () => {
    const messages = [row([{ input: { file_path: '/tmp/notes.md' }, output: published(1, 'a') }])]
    expect(
      nativeChatTurnClaudeArtifacts(messages, ['t1']).byTurn.get('t1')?.[0]?.artifact
    ).toMatchObject({ renderMode: 'claude-viewer', kind: 'document' })
  })

  it('reads structured results kept as JSON text', () => {
    const messages = [
      row([
        {
          input: { file_path: '/tmp/a.html' },
          output: JSON.stringify({ url: PAGE_URL, title: 'Libreta', seq: 4, version: 'v4' })
        }
      ])
    ]
    expect(
      nativeChatTurnClaudeArtifacts(messages, ['t1']).byTurn.get('t1')?.[0]?.artifact
    ).toMatchObject({ title: 'Libreta', latest: { versionId: 'v4', versionNumber: 4 } })
  })

  it('ignores failed, running, unanswered and non-publish calls', () => {
    const messages = [
      row([{ input: { file_path: '/a.html' }, output: published(1, 'a'), isError: true }]),
      row([{ input: { file_path: '/a.html' }, output: published(1, 'a'), running: true }]),
      row([{ input: { file_path: '/a.html' } }]),
      row([{ input: { action: 'open', url: PAGE_URL }, output: `Opened ${PAGE_URL}` }]),
      row([{ name: 'Bash', input: { command: 'echo' }, output: published(1, 'a') }])
    ]
    expect(
      nativeChatTurnClaudeArtifacts(
        messages,
        messages.map(() => 't1')
      ).byTurn.size
    ).toBe(0)
  })

  it('skips rows outside a turn and the partly loaded turn', () => {
    const messages = [publishPage(1), publishPage(2), publishPage(3)]
    const { byTurn } = nativeChatTurnClaudeArtifacts(messages, [undefined, 'old', 'new'], {
      partialTurnKey: 'old'
    })
    expect([...byTurn.keys()]).toEqual(['new'])
    expect(byTurn.get('new')?.[0]).toMatchObject({
      role: 'card',
      artifact: { latest: { versionNumber: 3 } }
    })
  })

  it('reuses what a message published when its row is unchanged', () => {
    const cache: NativeChatClaudeArtifactsCache = new WeakMap()
    const message = publishPage(1)
    nativeChatTurnClaudeArtifacts([message], ['t1'], { cache })
    expect(cache.has(message)).toBe(true)
    const again = nativeChatTurnClaudeArtifacts([message], ['t1'], { cache })
    expect(again.byTurn.get('t1')).toHaveLength(1)
  })
})
