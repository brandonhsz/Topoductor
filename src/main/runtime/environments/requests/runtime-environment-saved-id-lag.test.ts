// A paired host restarts with a new runtime id while the saved "last used" id cannot be written.
import '#shared/remote-runtime/host-store/environment-store-worker-test-fixture'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import {
  addEnvironmentFromPairingCode,
  markEnvironmentUsed,
  resolveEnvironment
} from '#shared/remote-runtime/host-store/runtime-environment-store'
import { addManagedTopodEnvironment } from '#shared/remote-runtime/host-store/runtime-environment-managed-topod-store'
import { answeringManagedTopodServer } from '../../../managed-server/lifecycle/topod-managed-tunnel-identity'
import { topodMigrationDestinationFor } from '../../../managed-server/lifecycle/topod-runtime-conversion-wiring'
import { abandonTopodConversion } from '../../../managed-server/migration/cutover/topod-conversion-abandon'
import { Store } from '../../../persistence/loading-store/store'
import {
  closeTestStores,
  createSqliteTestStore
} from '../../../persistence/persistence-test-harness'
import { fenceTopodMigrationSource } from '../../../ssh/migration-source/topod-migration-source-fence'
import { SshTargetTopodClaims } from '../../../ssh/targets/ssh-target-topod-claims'
import { TopoRuntimeService } from '../../topo-runtime'
import { defineMethod } from '../../rpc/core'
import { STATUS_METHODS } from '../../rpc/methods/host-management/status'
import { TOPOD_MIGRATION_METHODS } from '../../rpc/methods/topod/topod-migration'
import { TopoRuntimeRpcServer } from '../../rpc/server/runtime-rpc'
import { closeRemoteRuntimeRequestConnection } from '../connections/runtime-environment-request-connections'
import { callRuntimeEnvironment } from './runtime-environment-transport-routing'

vi.mock('#shared/remote-runtime/host-store/runtime-environment-usage-record', () => ({
  recordRuntimeEnvironmentUsage: () => {}
}))

const UPLOAD = 'agentSessionAttachment.uploadStart'
const cleanups: (() => Promise<void> | void)[] = []
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).toReversed()) {
    await cleanup()
  }
  await closeTestStores()
})

async function startHost(userDataPath: string, wsPort: number, store?: Store) {
  const runtime = new TopoRuntimeService(store)
  const received: string[] = []
  const server = new TopoRuntimeRpcServer({
    runtime,
    userDataPath,
    enableWebSocket: true,
    wsPort,
    methods: [
      ...STATUS_METHODS,
      ...TOPOD_MIGRATION_METHODS,
      defineMethod({
        name: UPLOAD,
        permission: 'workspace',
        share: 'not-shared',
        callers: { phone: 'refused', teammate: 'refused' },
        params: null,
        handler: () => {
          received.push(UPLOAD)
          return { started: true }
        }
      })
    ]
  })
  await server.start()
  cleanups.push(() => server.stop().catch(() => {}))
  return { server, received, runtimeId: runtime.parts.host.getRuntimeId() }
}

it('sends a pinned upload to the verified host when its saved id lags, and to no other host', async () => {
  const hostData = mkdtempSync(join(tmpdir(), 'topo-saved-id-host-'))
  const clientData = mkdtempSync(join(tmpdir(), 'topo-saved-id-client-'))
  cleanups.push(() => {
    rmSync(hostData, { recursive: true, force: true })
    rmSync(clientData, { recursive: true, force: true })
  })
  const host = await startHost(hostData, 0)
  const offer = host.server.createPairingOffer({
    address: '127.0.0.1',
    scope: 'runtime',
    name: 'Desk'
  })
  if (!offer.available) {
    throw new Error('WebSocket pairing unavailable')
  }
  const { id } = await addEnvironmentFromPairingCode(clientData, {
    name: 'Bot PC',
    pairingCode: offer.pairingUrl
  })
  cleanups.push(() => closeRemoteRuntimeRequestConnection(id))
  await markEnvironmentUsed(clientData, id, { runtimeId: 'before-restart' })
  const saved = await resolveEnvironment(clientData, id)
  const pairing = saved.pairingRevision ?? saved.createdAt
  const upload = (runtimeId: string, pairingRevision = pairing) =>
    callRuntimeEnvironment(clientData, id, UPLOAD, undefined, 5_000, pairingRevision, undefined, {
      expectedEnvironmentRuntimeId: runtimeId
    })
  const refused = { ok: false, error: { code: 'runtime_environment_changed' } }

  expect((await callRuntimeEnvironment(clientData, id, 'status.get', undefined)).ok).toBe(true)
  await expect(upload(host.runtimeId)).resolves.toMatchObject({ result: { started: true } })

  await expect(
    callRuntimeEnvironment(clientData, id, 'terminal.send', undefined, 5_000, pairing, undefined, {
      expectedEnvironmentRuntimeId: host.runtimeId
    })
  ).resolves.toMatchObject(refused)
  await expect(upload('another-runtime')).resolves.toMatchObject(refused)
  await expect(upload(host.runtimeId, pairing + 1)).resolves.toMatchObject(refused)
  expect(host.received).toHaveLength(1)

  await host.server.stop()
  const replacement = await startHost(hostData, Number(new URL(saved.endpoints[0].endpoint).port))
  await expect(upload(host.runtimeId)).resolves.toMatchObject(refused)
  expect(replacement.received).toHaveLength(0)
})

it('releases a paused SSH move at the restarted server, and never moves on to a second one', async () => {
  const hostData = mkdtempSync(join(tmpdir(), 'topo-saved-id-host-'))
  const clientData = mkdtempSync(join(tmpdir(), 'topo-saved-id-client-'))
  cleanups.push(async () => {
    await closeTestStores()
    rmSync(hostData, { recursive: true, force: true })
    rmSync(clientData, { recursive: true, force: true })
  })
  const hostStore = createSqliteTestStore(Store, { dataFile: join(hostData, 'topo-data.json') })
  const host = await startHost(hostData, 0, hostStore)
  const offer = host.server.createPairingOffer({
    address: '127.0.0.1',
    scope: 'runtime',
    name: 'Desk'
  })
  if (!offer.available) {
    throw new Error('WebSocket pairing unavailable')
  }
  const port = Number(new URL(offer.endpoint).port)
  const environmentId = '6f1f2a52-2d0a-4a55-9d0e-1f5f6f0e8a11'
  const targetId = 'ssh-prod'
  await addManagedTopodEnvironment(clientData, {
    id: environmentId,
    name: 'Managed',
    pairingCode: offer.pairingUrl,
    topodDeployment: {
      sshTargetId: targetId,
      sshTargetGeneration: 2,
      localPort: port,
      remotePort: port
    }
  })
  await markEnvironmentUsed(clientData, environmentId, { runtimeId: 'before-restart' })

  const store = createSqliteTestStore(Store, { dataFile: join(clientData, 'topo-data.json') })
  store.parts.sshTargets.addSshTarget({
    id: targetId,
    label: 'Production',
    host: 'prod.example.com',
    port: 22,
    username: 'deploy',
    generation: 2
  })
  const claims = new SshTargetTopodClaims(store)
  const fenced = await fenceTopodMigrationSource({
    userDataPath: clientData,
    store,
    claims,
    targetId,
    destinationEnvironmentId: environmentId,
    destinationName: 'Managed',
    terminalProof: { verdict: 'exited', provenPtyIds: [] }
  })
  if (fenced.outcome !== 'fenced') {
    throw new Error('expected a fence')
  }

  const moving = topodMigrationDestinationFor(
    await answeringManagedTopodServer(await resolveEnvironment(clientData, environmentId))
  )
  await expect(moving.readState(fenced.cutover.manifest)).resolves.toMatchObject({
    state: 'absent'
  })
  await host.server.stop()
  await startHost(hostData, port, hostStore)
  await expect(moving.stage(fenced.cutover.manifest)).rejects.toThrow(
    'topod_migration_destination_runtime_mismatch'
  )

  await expect(
    abandonTopodConversion({
      userDataPath: clientData,
      store,
      claims,
      targetId,
      destinationFor: topodMigrationDestinationFor
    })
  ).resolves.toEqual({ outcome: 'released', evidence: 'catalog-absent' })
  expect(store.getSshTarget(targetId)?.topodFence).toBeUndefined()
})
