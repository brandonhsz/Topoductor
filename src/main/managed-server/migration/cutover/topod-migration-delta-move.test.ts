import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { addManagedTopodEnvironment } from '../../../../shared/remote-runtime/host-store/runtime-environment-managed-topod-store'
import { encodePairingOffer } from '../../../../shared/remote-runtime/pairing/pairing'
import type { SshTarget } from '../../../../shared/remote-runtime/ssh/ssh-types'
import {
  closeTestStores,
  createSqliteTestStore
} from '../../../persistence/persistence-test-harness'
import { Store } from '../../../persistence/loading-store/store'
import { retainTopodMigrationSource } from '../../../persistence/migrating-topod-catalog/retained-source/topod-migration-source-retention'
import { fenceTopodMigrationSource } from '../../../ssh/migration-source/topod-migration-source-fence'
import { SshTargetTopodClaims } from '../../../ssh/targets/ssh-target-topod-claims'
import { commitTopodMigrationDestination } from './topod-migration-cutover-coordinator'
import { runTopodDeltaMove } from './topod-migration-delta-move'
import { fakeTopodMigrationDestination } from './testing/topod-migration-destination-fake'

// The store's worker runs only in a built app.
vi.mock(
  '../../../../shared/remote-runtime/host-store/runtime-environment-managed-topod-store',
  () =>
    import('../../../../shared/remote-runtime/host-store/runtime-environment-managed-topod-operations')
)

const TARGET: SshTarget = {
  id: 'ssh-prod',
  label: 'Production',
  host: 'prod.example.com',
  port: 22,
  username: 'deploy',
  generation: 2
}
const ENV = '6f1f2a52-2d0a-4a55-9d0e-1f5f6f0e8a11'

const directories: string[] = []
afterEach(async () => {
  await closeTestStores()
  for (const directory of directories.splice(0)) {
    rmSync(directory, { recursive: true, force: true })
  }
})

const repoAt = (id: string, path: string) => ({
  id,
  path,
  displayName: id,
  badgeColor: '#737373',
  addedAt: 1,
  kind: 'git' as const,
  connectionId: TARGET.id
})

it('names the folder the server already has when it refuses the new projects', async () => {
  const userDataPath = mkdtempSync(join(tmpdir(), 'topod-delta-move-'))
  directories.push(userDataPath)
  const environment = await addManagedTopodEnvironment(userDataPath, {
    id: ENV,
    name: 'Managed',
    pairingCode: encodePairingOffer({
      v: 2,
      endpoint: 'ws://127.0.0.1:41000',
      deviceToken: 'token',
      publicKeyB64: Buffer.alloc(32, 1).toString('base64')
    }),
    topodDeployment: {
      sshTargetId: TARGET.id,
      sshTargetGeneration: 2,
      localPort: 41000,
      remotePort: 6768
    }
  })
  const store = createSqliteTestStore(Store, { dataFile: join(userDataPath, 'topo-data.json') })
  store.parts.sshTargets.addSshTarget(TARGET)
  store.addRepo(repoAt('moved', '/srv/moved'))
  const claims = new SshTargetTopodClaims(store)
  const destination = fakeTopodMigrationDestination()
  const fenced = await fenceTopodMigrationSource({
    userDataPath,
    store,
    claims,
    targetId: TARGET.id,
    destinationEnvironmentId: ENV,
    destinationName: 'Managed',
    terminalProof: { verdict: 'exited', provenPtyIds: [] }
  })
  if (fenced.outcome !== 'fenced') {
    throw new Error('expected a fence')
  }
  const { migrationId } = fenced.cutover
  await commitTopodMigrationDestination({ userDataPath, store, claims, destination }, migrationId)
  await retainTopodMigrationSource(userDataPath, migrationId, store)

  store.addRepo(repoAt('new', '/srv/new'))
  const changed = { environmentId: ENV, sourceChangedAt: '2026-12-25T00:00:00.000Z' }
  store.parts.sshTargets.updateSshTarget(TARGET.id, { topodFence: changed })
  destination.stage.mockRejectedValue(
    new Error('topod_migration_stage_failed:topod_migration_repository_path_conflict:/srv/new')
  )

  await expect(
    runTopodDeltaMove({
      userDataPath,
      store,
      claims,
      target: store.getSshTarget(TARGET.id)!,
      environment,
      connectDestination: async () => destination,
      censusHost: async () => ({ verdict: 'exited', count: 0 }),
      runTargetLifecycle: (_id, operation) => operation()
    })
  ).resolves.toMatchObject({ outcome: 'refused', conflictPath: '/srv/new' })
  // The host still offers the move or keeping the server's version.
  expect(store.getSshTarget(TARGET.id)?.topodFence).toEqual(changed)
})
