import { describe, expect, it, vi } from 'vitest'
import {
  structuredAgentSessionPaneKey,
  structuredAgentSessionTabId
} from '../../../shared/agent-session/view/structured-agent-session-projection'
import {
  createClaudeArtifactStructuredFrames,
  withArtifactCapture
} from './claude-artifact-structured-frames'
import { setClaudeArtifactCaptureTarget } from './claude-artifact-capture-entry'

const URL = 'https://claude.ai/artifact/5BLZHbn4X7qqgDZVKeZrDi'
const TEXT = `Published page.html at ${URL} (Version 1, version id v-1)`

function assistant(content: unknown[]): Record<string, unknown> {
  return {
    type: 'assistant',
    session_id: 'claude-provider-1',
    uuid: 'a-1',
    parent_tool_use_id: null,
    message: { id: 'msg-1', role: 'assistant', content }
  }
}

function user(content: unknown[], extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    type: 'user',
    session_id: 'claude-provider-1',
    uuid: 'u-1',
    parent_tool_use_id: null,
    message: { role: 'user', content },
    ...extra
  }
}

function setup(cwd: string | null = '/work') {
  const capture = vi.fn()
  const observer = createClaudeArtifactStructuredFrames({
    sessionId: 'chat-1',
    worktreeId: 'repo::/w',
    capture
  })
  // Session events wrap each stream-json frame; the root init frame names the working directory.
  const frames = {
    observe: (message: Record<string, unknown>) => observer.observe({ type: 'message', message })
  }
  if (cwd) {
    frames.observe({ type: 'system', subtype: 'init', cwd, parent_tool_use_id: null })
  }
  observer.observe({ type: 'ended' })
  return { frames, capture }
}

describe('createClaudeArtifactStructuredFrames', () => {
  it('hands a paired Artifact tool_use and tool_result to capture as a chat publish', () => {
    const { frames, capture } = setup()
    const input = { file_path: 'page.html', title: 'Hi' }
    frames.observe(assistant([{ type: 'tool_use', id: 'toolu_1', name: 'Artifact', input }]))
    expect(capture).not.toHaveBeenCalled()

    frames.observe(
      user([
        { type: 'tool_result', tool_use_id: 'toolu_1', content: [{ type: 'text', text: TEXT }] }
      ])
    )

    expect(capture).toHaveBeenCalledWith({
      tool: 'Artifact',
      input,
      output: [{ type: 'text', text: TEXT }],
      cwd: '/work',
      origin: {
        surface: 'chat',
        worktreeId: 'repo::/w',
        paneKey: structuredAgentSessionPaneKey(structuredAgentSessionTabId('chat-1'), 'chat-1'),
        agentSessionId: 'chat-1'
      }
    })
  })

  it("prefers the frame's structured tool_use_result over the result text", () => {
    const { frames, capture } = setup()
    const structured = { url: URL, version: 'v-1', seq: 1 }
    frames.observe(
      assistant([{ type: 'tool_use', id: 'toolu_1', name: 'mcp__x__Artifact', input: {} }])
    )
    frames.observe(
      user([{ type: 'tool_result', tool_use_id: 'toolu_1', content: TEXT }], {
        tool_use_result: structured
      })
    )

    expect(capture).toHaveBeenCalledWith(expect.objectContaining({ output: structured }))
  })

  it('ignores other tools, failed results, unpaired results and repeated results', () => {
    const { frames, capture } = setup()
    frames.observe(assistant([{ type: 'tool_use', id: 'toolu_b', name: 'Bash', input: {} }]))
    frames.observe(user([{ type: 'tool_result', tool_use_id: 'toolu_b', content: TEXT }]))
    frames.observe(user([{ type: 'tool_result', tool_use_id: 'toolu_x', content: TEXT }]))
    frames.observe(assistant([{ type: 'tool_use', id: 'toolu_e', name: 'Artifact', input: {} }]))
    frames.observe(
      user([{ type: 'tool_result', tool_use_id: 'toolu_e', content: 'boom', is_error: true }])
    )
    frames.observe(assistant([{ type: 'tool_use', id: 'toolu_1', name: 'Artifact', input: {} }]))
    frames.observe(user([{ type: 'tool_result', tool_use_id: 'toolu_1', content: TEXT }]))
    frames.observe(user([{ type: 'tool_result', tool_use_id: 'toolu_1', content: TEXT }]))
    frames.observe({ type: 'result' })

    expect(capture).toHaveBeenCalledTimes(1)
  })

  it('never throws on malformed frames', () => {
    const { frames, capture } = setup(null)
    expect(() => frames.observe({ type: 'assistant', message: 'nope' })).not.toThrow()
    expect(() => frames.observe({ type: 'user', message: { content: [null, 4] } })).not.toThrow()
    expect(capture).not.toHaveBeenCalled()
  })
})

describe('withArtifactCapture', () => {
  it('passes every event through and captures through the shared entry', () => {
    const emit = vi.fn()
    const capture = vi.fn()
    setClaudeArtifactCaptureTarget({ capturePostToolUse: vi.fn(), captureToolCall: capture })
    const wrapped = withArtifactCapture(
      { identity: { sessionId: 'chat-1' }, launch: { location: { workspaceId: 'repo::/w' } } },
      emit
    )
    const send = (message: Record<string, unknown>) =>
      wrapped('session', 'events', { type: 'message', message })

    send({ type: 'system', subtype: 'init', cwd: '/work', parent_tool_use_id: null })
    send(assistant([{ type: 'tool_use', id: 'toolu_1', name: 'Artifact', input: {} }]))
    send(user([{ type: 'tool_result', tool_use_id: 'toolu_1', content: TEXT }]))
    setClaudeArtifactCaptureTarget(null)

    expect(emit).toHaveBeenCalledTimes(3)
    expect(capture).toHaveBeenCalledWith(
      expect.objectContaining({
        cwd: '/work',
        origin: expect.objectContaining({ surface: 'chat', worktreeId: 'repo::/w' })
      })
    )
  })
})
