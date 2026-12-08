import { afterEach, describe, expect, it } from 'vitest'
import { createPluginWorkerRuntime } from '../../plugins/workers/plugin-host-runtime'
import {
  pluginCancel,
  pluginEvent,
  pluginRequest,
  pluginResult,
  type PluginEnvelope
} from '../../../shared/plugins/frames/plugin-protocol'
import { readAgentToolCall, type AgentToolCallOwner } from './agent-tool-call-reader'
import { clearAgentToolCallInputs, moveAgentToolCallInputs } from './agent-tool-input-cache'

function owner(hookEventName: string, paneKey = 'pane-1'): AgentToolCallOwner {
  return { paneKey, worktreeId: 'wt-1', hookEventName }
}

afterEach(() => {
  clearAgentToolCallInputs()
})

describe('readAgentToolCall', () => {
  it('maps Pi tool_call to before and correlates tool_execution_end input by toolCallId across nested/concurrent calls', () => {
    expect(
      readAgentToolCall(
        'pi',
        {
          payload: {
            tool_name: 'codemode',
            tool_call_id: 'outer-1',
            tool_input: { code: 'tools.edit(...)' }
          }
        },
        owner('tool_execution_start')
      )
    ).toBeNull()

    expect(
      readAgentToolCall(
        'pi',
        {
          payload: {
            tool_name: 'edit',
            tool_call_id: 'nested-1',
            parent_tool_call_id: 'outer-1',
            tool_input: { path: 'src/a.ts' }
          }
        },
        owner('tool_call')
      )
    ).toEqual({
      phase: 'before',
      payload: {
        agent: 'pi',
        workspaceId: 'wt-1',
        tool: 'edit',
        callId: 'nested-1',
        input: { path: 'src/a.ts' }
      }
    })

    expect(
      readAgentToolCall(
        'pi',
        {
          payload: {
            tool_name: 'edit',
            tool_call_id: 'nested-2',
            parent_tool_call_id: 'outer-1',
            tool_input: { path: 'src/b.ts' }
          }
        },
        owner('tool_call')
      )
    ).toEqual({
      phase: 'before',
      payload: {
        agent: 'pi',
        workspaceId: 'wt-1',
        tool: 'edit',
        callId: 'nested-2',
        input: { path: 'src/b.ts' }
      }
    })

    expect(
      readAgentToolCall(
        'pi',
        { payload: { tool_name: 'edit', tool_call_id: 'nested-2' } },
        owner('tool_execution_end')
      )
    ).toEqual({
      phase: 'after',
      payload: {
        agent: 'pi',
        workspaceId: 'wt-1',
        tool: 'edit',
        callId: 'nested-2',
        input: { path: 'src/b.ts' }
      }
    })

    moveAgentToolCallInputs('pane-1', 'pane-2')
    expect(
      readAgentToolCall(
        'pi',
        { payload: { tool_name: 'codemode', tool_call_id: 'outer-1' } },
        owner('tool_execution_end', 'pane-2')
      )
    ).toEqual({
      phase: 'after',
      payload: {
        agent: 'pi',
        workspaceId: 'wt-1',
        tool: 'codemode',
        callId: 'outer-1',
        input: { code: 'tools.edit(...)' }
      }
    })

    // Without a callId, unrelated calls never inherit another call's cached input.
    expect(
      readAgentToolCall('pi', { payload: { tool_name: 'edit' } }, owner('tool_execution_end'))
    ).toEqual({
      phase: 'after',
      payload: {
        agent: 'pi',
        workspaceId: 'wt-1',
        tool: 'edit',
        input: null
      }
    })
  })

  it('caps cached Pi tool inputs and clears them on agent_end', () => {
    for (let index = 0; index < 520; index += 1) {
      readAgentToolCall(
        'pi',
        {
          payload: {
            tool_name: 'edit',
            tool_call_id: `call-${index}`,
            tool_input: { index }
          }
        },
        owner('tool_call')
      )
    }

    expect(
      readAgentToolCall(
        'pi',
        { payload: { tool_name: 'edit', tool_call_id: 'call-0' } },
        owner('tool_execution_end')
      )?.payload.input
    ).toBeNull()

    expect(
      readAgentToolCall(
        'pi',
        { payload: { tool_name: 'edit', tool_call_id: 'call-519' } },
        owner('tool_execution_end')
      )?.payload.input
    ).toEqual({ index: 519 })

    expect(readAgentToolCall('pi', { payload: {} }, owner('agent_end'))).toBeNull()
    expect(
      readAgentToolCall(
        'pi',
        { payload: { tool_name: 'edit', tool_call_id: 'call-518' } },
        owner('tool_execution_end')
      )?.payload.input
    ).toBeNull()
  })

  it('reads Antigravity toolCall fields, callId, and output', () => {
    expect(
      readAgentToolCall(
        'antigravity',
        {
          payload: {
            toolCall: { id: 'agy-1', name: 'edit_file', args: { Path: 'src/a.ts' } },
            error: 'permission denied'
          }
        },
        owner('PostToolUse')
      )
    ).toEqual({
      phase: 'after',
      payload: {
        agent: 'antigravity',
        workspaceId: 'wt-1',
        tool: 'edit_file',
        callId: 'agy-1',
        input: { Path: 'src/a.ts' },
        output: 'permission denied'
      }
    })
  })

  it('cancels descendant host calls when a plugin worker hook invocation is cancelled', async () => {
    const sent: PluginEnvelope[] = []
    const runtime = createPluginWorkerRuntime({
      send: (message) => sent.push(message),
      importModule: async () => ({
        default(api: {
          hooks: { on: (event: string, fn: (event: unknown) => Promise<void>) => void }
          host: { call: (method: string, params: unknown) => Promise<unknown> }
        }) {
          api.hooks.on('agent.tool.after', async (event) => {
            await api.host.call('workspace.list', event)
          })
        }
      }),
      exit: () => {
        throw new Error('unexpected worker exit')
      }
    })
    await runtime.handleMessage(
      pluginEvent('init', {
        pluginId: 'test.cancel',
        pluginRoot: '/virtual',
        mainEntry: 'index.js',
        grantedCapabilities: []
      })
    )

    const first = runtime.handleMessage(
      pluginRequest(1, 'hook.run', { event: 'agent.tool.after', payload: { callId: 'c1' } })
    )
    await runtime.handleMessage(pluginCancel(1))
    await first

    const hostReq = sent.find((m) => m.kind === 'req')
    expect(hostReq?.kind).toBe('req')
    expect(
      sent.some((m) => m.kind === 'cancel' && hostReq?.kind === 'req' && m.id === hostReq.id)
    ).toBe(true)

    // Subsequent valid invocation still completes cleanly.
    const second = runtime.handleMessage(
      pluginRequest(2, 'hook.run', { event: 'agent.tool.after', payload: { callId: 'c2' } })
    )
    const secondHostReq = sent.filter((m) => m.kind === 'req')[1]
    expect(secondHostReq?.kind).toBe('req')
    if (secondHostReq?.kind === 'req') {
      await runtime.handleMessage(pluginResult(secondHostReq.id, []))
    }
    await second
    expect(sent.some((m) => m.kind === 'res' && m.id === 2 && !m.error)).toBe(true)
  })
})
