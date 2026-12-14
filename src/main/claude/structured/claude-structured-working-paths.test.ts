import { afterEach, describe, expect, it, vi } from 'vitest'
import { setAgentWorkingDirectoryObserver } from '../../agent-hooks/tool-events/agent-working-directory-observer'
import { withWorkingPathObservation } from './claude-structured-working-paths'

const SAILFISH = 'topo::/ws/Topoductor/sailfish'

function assistantFrame(content: unknown[]) {
  return {
    type: 'message',
    message: { type: 'assistant', message: { role: 'assistant', content } }
  }
}

describe('structured Claude chat working paths', () => {
  afterEach(() => setAgentWorkingDirectoryObserver(null))

  // A chat has no PTY hooks, so a Write into another project's worktree only shows in its frames.
  it('reports files a chat edits by absolute path and still emits every event', () => {
    const observer = vi.fn()
    setAgentWorkingDirectoryObserver(observer)
    const emit = vi.fn()
    const wrapped = withWorkingPathObservation(
      { launch: { location: { workspaceId: SAILFISH } } },
      emit
    )
    const frame = assistantFrame([
      { type: 'text', text: 'writing' },
      {
        type: 'tool_use',
        id: 'toolu_1',
        name: 'Write',
        input: { file_path: '/tmp/scratchpad/backend-probe/NOTE.md' }
      },
      { type: 'tool_use', id: 'toolu_2', name: 'Read', input: { file_path: '/elsewhere/a.ts' } },
      { type: 'tool_use', id: 'toolu_3', name: 'Edit', input: { file_path: 'relative.ts' } }
    ])

    wrapped('session', 'events', frame)
    wrapped('session', 'events', { type: 'ended' })

    expect(observer).toHaveBeenCalledTimes(1)
    expect(observer).toHaveBeenCalledWith({
      worktreeId: SAILFISH,
      path: '/tmp/scratchpad/backend-probe/NOTE.md'
    })
    expect(emit).toHaveBeenCalledTimes(2)
  })

  it('stays quiet without a workspace', () => {
    const observer = vi.fn()
    setAgentWorkingDirectoryObserver(observer)
    withWorkingPathObservation({}, vi.fn())(
      'session',
      'events',
      assistantFrame([{ type: 'tool_use', id: 't', name: 'Write', input: { file_path: '/x/y' } }])
    )
    expect(observer).not.toHaveBeenCalled()
  })
})
