import { afterEach, describe, expect, it, vi } from 'vitest'
import { quoteCliCommandArgument } from '../arguments/shell-command-quote'
import type { RuntimeClient } from '../runtime/client'
import { RuntimeClientError } from '../runtime/connection/types'
import { refuseCurrentForRemoval } from './worktree-removal-current-refusal'

const CWD = process.cwd()
const WORKTREE_ID = `repo-1::${CWD}`

afterEach(() => {
  vi.unstubAllEnvs()
})

function stubCallerEnv(): void {
  for (const name of [
    'TOPO_WORKTREE_ID',
    'TOPO_WORKSPACE_ID',
    'TOPO_AGENT_SESSION_ID',
    'TOPO_TERMINAL_HANDLE',
    'TOPO_PANE_KEY',
    'TOPO_AGENT_LAUNCH_TOKEN',
    'TOPO_RUNTIME_SOURCE_ID',
    'TOPO_RUNTIME_SOURCE_INCARNATION',
    'TOPO_RUNTIME_SOURCE_PROFILE_PATH'
  ]) {
    vi.stubEnv(name, '')
  }
}

function catalogClient(worktrees: unknown[]): RuntimeClient {
  const client = {
    isRemote: false,
    call: async (method: string) => {
      if (method === 'worktree.list') {
        return { result: { worktrees } }
      }
      if (method === 'folderWorkspace.list') {
        return { result: { folderWorkspaces: [] } }
      }
      throw new Error(`unexpected ${method}`)
    }
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: refusal only reads isRemote and calls these two catalog RPCs.
  return client as unknown as RuntimeClient
}

function hasNextSteps(data: unknown): data is { nextSteps: string[] } {
  if (!data || typeof data !== 'object' || !('nextSteps' in data)) {
    return false
  }
  const steps = data.nextSteps
  return Array.isArray(steps) && steps.every((step) => typeof step === 'string')
}

async function refusal(
  flags: Map<string, string | boolean>,
  worktrees: unknown[]
): Promise<string[]> {
  try {
    await refuseCurrentForRemoval(flags, CWD, catalogClient(worktrees))
  } catch (error) {
    if (error instanceof RuntimeClientError && hasNextSteps(error.data)) {
      return error.data.nextSteps
    }
    throw error
  }
  throw new Error('expected the current selector to be refused')
}

describe('worktree rm current refusal follow-ups', () => {
  it('keeps an explicit local pin on the suggested removal command', async () => {
    stubCallerEnv()
    const flags = new Map([
      ['worktree', 'current'],
      ['environment', 'local']
    ])
    const worktrees = [{ id: WORKTREE_ID, repoId: 'repo-1', path: CWD, hostId: 'local' }]

    expect(await refusal(flags, worktrees)).toEqual([
      `topo worktree rm --worktree ${quoteCliCommandArgument(`id:${WORKTREE_ID}`)} --environment local`
    ])
  })

  it('keeps an explicit local pin on the workspace listing fallback', async () => {
    stubCallerEnv()
    const flags = new Map([
      ['worktree', 'current'],
      ['environment', 'local']
    ])

    expect(await refusal(flags, [])).toEqual([
      'Find the workspace with `topo worktree ps --json --environment local` and pass its `address.worktree`.'
    ])
  })

  it('leaves the follow-up unchanged without an explicit server selection', async () => {
    stubCallerEnv()
    const worktrees = [{ id: WORKTREE_ID, repoId: 'repo-1', path: CWD, hostId: 'local' }]

    expect(await refusal(new Map([['worktree', 'current']]), worktrees)).toEqual([
      `topo worktree rm --worktree ${quoteCliCommandArgument(`id:${WORKTREE_ID}`)}`
    ])
  })
})
