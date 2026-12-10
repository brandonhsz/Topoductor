import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { BrainStore } from './brain-store'
import { inProcessBrain } from './brain-ops'
import { brainLaunchInstructions, setBrainLaunchAccess } from './brain-launch-instructions'

const panel = {
  gitRemoteIdentity: {
    canonicalKey: 'github.com/avena/panel',
    remoteName: 'origin',
    remoteUrl: 'git@github.com:avena/panel.git'
  }
}
const store = {
  getRepo: (repoId: string) => (repoId === 'repo-1' ? panel : undefined),
  getBots: () => [{ folderWorkspaceId: 'bot-home' }]
}

let brain: BrainStore

function remember(scope: string, title: string): void {
  const proposal = brain.propose({ scope, title, body: 'x', proposedBy: 'agent' })
  brain.decide(proposal.id, 'approve')
}

beforeEach(() => {
  brain = BrainStore.open(':memory:', { hostId: 'host-a' })
  setBrainLaunchAccess(() => inProcessBrain(() => brain))
})

afterEach(() => {
  setBrainLaunchAccess(null)
  brain.dispose()
})

describe('brainLaunchInstructions', () => {
  it('lists the global and repo pages and how to use the brain', async () => {
    remember('global', 'Responder en español')
    remember('repo:github.com/avena/panel', 'Deploy al mergear')
    remember('repo:github.com/avena/otro', 'Otro repo')

    const text = await brainLaunchInstructions('repo-1::/work/panel', store)

    expect(text).toContain('- Responder en español (`responder-en-espanol`)')
    expect(text).toContain('- Deploy al mergear (`deploy-al-mergear`)')
    expect(text).not.toContain('Otro repo')
    expect(text).toContain('topo brain propose')
  })

  it('still tells an agent about an empty brain', async () => {
    expect(await brainLaunchInstructions(undefined, store)).toContain('(empty so far)')
  })

  it("keeps the owner's memory out of a bot's chats", async () => {
    remember('global', 'Privado')
    expect(await brainLaunchInstructions('folder:bot-home', store)).toBeNull()
  })

  it('adds nothing without a runtime brain', async () => {
    setBrainLaunchAccess(null)
    expect(await brainLaunchInstructions('repo-1::/work/panel', store)).toBeNull()
  })
})
