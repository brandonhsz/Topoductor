import { describe, expect, it, vi } from 'vitest'
import type { ClaudeManagedAccount } from '../../../../../../shared/managed-account-types'
import { resolveClaudePaneFolder, type ClaudeHostFolders } from './claude-pane-account-folder'

vi.mock('../../../renderer-app-platform', () => ({ getRendererAppPlatform: () => 'win32' }))

function saved(id: string, paths: Partial<ClaudeManagedAccount>): ClaudeManagedAccount {
  return {
    id,
    email: `${id}@example.test`,
    managedAuthPath: '',
    authMethod: 'subscription-oauth',
    createdAt: 0,
    updatedAt: 0,
    lastAuthenticatedAt: 0,
    ...paths
  }
}

describe('resolveClaudePaneFolder', () => {
  it('folds case for Windows folders only, never for WSL Linux folders', () => {
    const host: ClaudeHostFolders = { accounts: [], systemDefaultHome: '/home/alice/.claude' }
    const lower = saved('lower', { wslLinuxAuthPath: '/home/alice/config' })
    const upper = saved('upper', { wslLinuxAuthPath: '/home/alice/Config' })
    const linuxTranscript = '/home/alice/Config/projects/p/s.jsonl'
    expect(resolveClaudePaneFolder(linuxTranscript, [lower, upper], host)).toEqual({
      kind: 'account',
      accountId: 'upper'
    })
    expect(resolveClaudePaneFolder(linuxTranscript, [lower], host)).toEqual({
      kind: 'own-folder'
    })
    const windows = saved('win', { managedAuthPath: 'C:\\Users\\Alice\\.topo\\claude' })
    expect(
      resolveClaudePaneFolder(
        'c:\\users\\alice\\.topo\\claude\\projects\\p\\s.jsonl',
        [windows],
        host
      )
    ).toEqual({ kind: 'account', accountId: 'win' })
  })
})
