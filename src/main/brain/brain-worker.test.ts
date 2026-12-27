import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { inProcessBotsDbWorkerClient } from '../bots/work/bot-work-worker.test-fixture'
import { closeBotsDbStores } from '../bots/db-worker/bots-db-worker-entry'
import { BrainError } from '../../shared/brain/brain-types'
import { brainStoreFile } from './brain-ops'

const cleanups: (() => void)[] = []

afterEach(() => {
  for (const cleanup of cleanups.splice(0)) {
    cleanup()
  }
})

function workerBrain() {
  const dir = mkdtempSync(join(tmpdir(), 'brain-worker-'))
  const client = inProcessBotsDbWorkerClient()
  cleanups.push(() => {
    client.dispose()
    closeBotsDbStores()
    rmSync(dir, { recursive: true, force: true })
  })
  return client.brain(brainStoreFile(dir))
}

describe('the brain through the bots DB worker', () => {
  it('proposes, approves and searches on a real file', async () => {
    const brain = workerBrain()
    const proposal = await brain.propose({
      scope: 'global',
      title: 'Responder en español',
      body: 'El dueño quiere respuestas en español.',
      proposedBy: 'agent'
    })
    await brain.decide(proposal.id, 'approve')

    const hits = await brain.search('espanol', ['global'])
    expect(hits.map((hit) => hit.title)).toEqual(['Responder en español'])
  })

  it('keeps the store refusal and its code across the worker', async () => {
    const brain = workerBrain()
    const refusal = await brain.forget('missing', 'person').catch((error: unknown) => error)

    expect(refusal).toBeInstanceOf(BrainError)
    expect(refusal).toMatchObject({
      code: 'brain_page_not_found',
      message: 'brain_page_not_found: missing'
    })
  })
})
