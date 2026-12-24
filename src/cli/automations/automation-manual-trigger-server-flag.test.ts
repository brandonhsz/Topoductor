import { afterEach, describe, expect, it, vi } from 'vitest'
import { RuntimeClient } from '../runtime/client'
import { AUTOMATION_HANDLERS } from './automations'

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
})

describe('automations --trigger manual', () => {
  it('keeps the selected server on the manual-run follow-up command', async () => {
    const client = new RuntimeClient('/unused', undefined, null, null, 'topo')
    const create = (flags: Map<string, string | boolean>) =>
      AUTOMATION_HANDLERS['automations create']({ flags, client, cwd: '/unused', json: true })

    await expect(
      create(
        new Map([
          ['trigger', 'manual'],
          ['environment', 'build-box']
        ])
      )
    ).rejects.toThrow('`topo automations run <id> --environment build-box`')

    vi.stubEnv('TOPO_ENVIRONMENT', 'remote-env')
    await expect(
      create(
        new Map([
          ['trigger', 'manual'],
          ['environment', 'Local']
        ])
      )
    ).rejects.toThrow('`topo automations run <id> --environment local`')
  })
})
