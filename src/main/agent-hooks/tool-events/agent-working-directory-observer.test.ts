import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  observeAgentWorkingDirectory,
  readAgentHookCwd,
  readAgentHookEditedPath,
  setAgentWorkingDirectoryObserver
} from './agent-working-directory-observer'

describe('agent hook working directory', () => {
  afterEach(() => setAgentWorkingDirectoryObserver(null))

  it('reads cwd from a JSON string or object payload', () => {
    expect(readAgentHookCwd({ payload: JSON.stringify({ cwd: '/repos/AT/wt' }) })).toBe(
      '/repos/AT/wt'
    )
    expect(readAgentHookCwd({ payload: { cwd: ' /x ' } })).toBe('/x')
    expect(readAgentHookCwd({ payload: '{not json' })).toBeNull()
    expect(readAgentHookCwd({ payload: { tool_name: 'Bash' } })).toBeNull()
  })

  it('reports the owning workspace and never throws into the hook reply', () => {
    const observer = vi.fn(() => {
      throw new Error('boom')
    })
    setAgentWorkingDirectoryObserver(observer)
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    expect(() =>
      observeAgentWorkingDirectory({ worktreeId: 'topo::/w' }, { payload: { cwd: '/a' } })
    ).not.toThrow()
    expect(observer).toHaveBeenCalledWith({ worktreeId: 'topo::/w', path: '/a' })
    warn.mockRestore()
  })

  it('reads the absolute file an edit tool writes, not reads or relative paths', () => {
    const post = (tool_name: string, tool_input: unknown) => ({
      payload: { tool_name, tool_input }
    })
    expect(readAgentHookEditedPath(post('Write', { file_path: '/tmp/s/backend/A.java' }))).toBe(
      '/tmp/s/backend/A.java'
    )
    expect(readAgentHookEditedPath(post('NotebookEdit', { notebook_path: '/n.ipynb' }))).toBe(
      '/n.ipynb'
    )
    expect(readAgentHookEditedPath(post('Read', { file_path: '/tmp/s/backend/A.java' }))).toBeNull()
    expect(readAgentHookEditedPath(post('Edit', { file_path: 'src/A.java' }))).toBeNull()
  })

  // An agent that edits another project's worktree by path while its cwd stays home.
  it('reports both the cwd and a file edited outside it', () => {
    const observer = vi.fn()
    setAgentWorkingDirectoryObserver(observer)
    observeAgentWorkingDirectory(
      { worktreeId: 'mobile::/ws/steelhead' },
      {
        payload: {
          cwd: '/ws/steelhead',
          tool_name: 'Write',
          tool_input: { file_path: '/tmp/scratchpad/backend/src/A.java' }
        }
      }
    )
    expect(observer.mock.calls.map(([observation]) => observation.path)).toEqual([
      '/ws/steelhead',
      '/tmp/scratchpad/backend/src/A.java'
    ])
  })

  it('skips posts without an owner', () => {
    const observer = vi.fn()
    setAgentWorkingDirectoryObserver(observer)
    observeAgentWorkingDirectory({ worktreeId: null }, { payload: { cwd: '/a' } })
    expect(observer).not.toHaveBeenCalled()
  })
})
