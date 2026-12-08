import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  observeAgentWorkingDirectory,
  readAgentHookCwd,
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
    expect(observer).toHaveBeenCalledWith({ worktreeId: 'topo::/w', cwd: '/a' })
    warn.mockRestore()
  })

  it('skips posts without an owner', () => {
    const observer = vi.fn()
    setAgentWorkingDirectoryObserver(observer)
    observeAgentWorkingDirectory({ worktreeId: null }, { payload: { cwd: '/a' } })
    expect(observer).not.toHaveBeenCalled()
  })
})
