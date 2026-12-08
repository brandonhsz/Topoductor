import { afterEach, expect, it, vi } from 'vitest'
import { claudeFrame as frame } from '../../../../claude/structured/claude-structured-session-test-support'
import { setAgentWorkingDirectoryObserver } from '../../../../agent-hooks/tool-events/agent-working-directory-observer'
import { HOST_TEST_LOCATION } from './structured-agent-session-host-test-data'
import { fixture } from './structured-agent-session-claude-stop-contract-test-fixture'
import { eventually, openTurn } from './structured-agent-session-claude-stop-contract-test-actions'

afterEach(() => setAgentWorkingDirectoryObserver(null))

// A chat has no PTY hooks; its Write into another project's worktree reaches lineage adoption.
it("reports a chat's edit outside its workspace through the real Claude adapter", async () => {
  const observer = vi.fn()
  setAgentWorkingDirectoryObserver(observer)
  const connection = fixture.claude.connections[0]!
  await openTurn(connection)

  frame(connection, {
    type: 'assistant',
    uuid: 'write-elsewhere',
    parent_tool_use_id: null,
    message: {
      id: 'msg-2',
      role: 'assistant',
      content: [
        {
          type: 'tool_use',
          id: 'toolu_write',
          name: 'Write',
          input: { file_path: '/tmp/scratchpad/backend-probe/NOTE.md', content: 'hi' }
        }
      ]
    }
  })

  await eventually(() =>
    expect(observer).toHaveBeenCalledWith({
      worktreeId: HOST_TEST_LOCATION.workspaceId,
      path: '/tmp/scratchpad/backend-probe/NOTE.md'
    })
  )
})
