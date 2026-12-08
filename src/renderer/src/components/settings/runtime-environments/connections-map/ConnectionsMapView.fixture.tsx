import { useState } from 'react'
import type { PublicKnownRuntimeEnvironment } from '../../../../../../shared/remote-runtime/host-catalog/runtime-environments'
import { defineFixture } from '../../../../component-fixtures/component-fixture'
import type { ServerRowStatus } from '../../host-rows/ServerListRow'
import type { RuntimeHostDetails } from '../catalog/runtime-environment-host-details'
import { RuntimeServerRow } from '../server-rows/runtime-server-row'
import { RuntimeServerList } from '../server-rows/runtime-server-list'
import { buildConnectionsMapGraph, type PairedEnvironmentsReport } from './connections-map-graph'
import { ConnectionsMapView } from './ConnectionsMapView'

const NOW = Date.UTC(2026, 10, 25, 12)

function server(
  id: string,
  name: string,
  endpoints: string[],
  preferred = 0,
  overrides: Partial<PublicKnownRuntimeEnvironment> = {}
): PublicKnownRuntimeEnvironment {
  return {
    id,
    name,
    createdAt: 1,
    updatedAt: 1,
    lastUsedAt: NOW - 3 * 60 * 60 * 1000,
    runtimeId: `runtime-${id}`,
    hostKeyFingerprint: `key-${id}`,
    endpoints: endpoints.map((endpoint, index) => ({
      id: `${id}-${index}`,
      kind: 'websocket' as const,
      label: 'WebSocket',
      endpoint
    })),
    preferredEndpointId: `${id}-${preferred}`,
    ...overrides
  }
}

const environments = [
  server('studio', 'Studio Mac', ['ws://100.88.12.4:6768', 'ws://192.168.1.40:6768']),
  server('devbox', 'devbox', ['ws://127.0.0.1:49152', 'ws://10.0.0.12:6768'], 0, {
    connectionDependency: 'ssh-tunnel',
    sshAccess: {
      sshTargetId: 'devbox-ssh',
      sshTargetGeneration: 1,
      localPort: 49152,
      remotePort: 6768,
      endpointId: 'devbox-0',
      previousPreferredEndpointId: 'devbox-1'
    }
  }),
  server('gpu', 'GPU runner', ['wss://gpu.example.com', 'ws://100.70.3.9:6768'], 1)
]

const reports: Record<string, PairedEnvironmentsReport> = {
  studio: {
    kind: 'reported',
    environments: [
      { id: 's1', name: 'devbox', runtimeId: 'runtime-devbox' },
      { id: 's2', name: 'Build farm', runtimeId: 'runtime-farm' }
    ]
  },
  devbox: {
    kind: 'reported',
    environments: [{ id: 'd1', name: 'Laptop', runtimeId: 'runtime-me' }]
  },
  gpu: { kind: 'unsupported' }
}

const statuses: Record<string, ServerRowStatus> = {
  studio: { label: 'Connected', tone: 'success' },
  devbox: { label: 'Connected', tone: 'success' },
  gpu: { label: 'Unreachable', tone: 'muted' }
}

const details: Record<string, RuntimeHostDetails> = {
  studio: {
    status: 'ready',
    runtimeStatus: null,
    compatibility: { kind: 'ok', clientProtocolVersion: 1, serverProtocolVersion: 1 },
    error: null
  }
}

const graph = buildConnectionsMapGraph({
  thisMachine: { name: 'Brandon’s MacBook', runtimeId: 'runtime-me' },
  environments,
  reports,
  phones: [{ deviceId: 'iphone', name: 'iPhone 17', lastSeenAt: NOW - 5 * 60 * 1000 }],
  sshTargetLabel: (id) => (id === 'devbox-ssh' ? 'devbox.internal' : undefined)
})

const noop = (): void => {}

function MapHarness({
  initialSelectedId
}: {
  initialSelectedId: string | null
}): React.JSX.Element {
  const [selectedId, setSelectedId] = useState(initialSelectedId)
  return (
    <div className="bg-background p-4">
      <ConnectionsMapView
        graph={graph}
        statuses={statuses}
        selectedId={selectedId}
        onSelect={(id) => setSelectedId((current) => (current === id ? null : id))}
        now={NOW}
        renderServerDetails={(environment) => (
          <RuntimeServerRow
            environment={environment}
            details={details[environment.id]}
            isActive={environment.id === 'studio'}
            remoteUpdate={undefined}
            remoteServerUpdatesRunning={false}
            connecting={false}
            switching={false}
            disconnecting={false}
            removing={false}
            isBusy={false}
            onOpenUpdate={noop}
            onConnect={noop}
            onDisconnect={noop}
            onRemove={noop}
          />
        )}
        narrowFallback={
          <RuntimeServerList
            environments={environments}
            detailsByEnvironmentId={details}
            activeRuntimeEnvironmentId="studio"
            remoteServerUpdates={new Map()}
            remoteServerUpdatesRunning={false}
            connectingId={null}
            switchingValue={null}
            disconnectingId={null}
            removingId={null}
            isBusy={false}
            managedCatalog={{
              api: undefined,
              pending: [],
              targets: [],
              emptyTargets: [],
              loadFailed: false,
              resumingId: null,
              resume: async () => {},
              reload: async () => {}
            }}
            onOpenUpdate={noop}
            onConnect={noop}
            onDisconnect={noop}
            onRemove={noop}
            onMakeDefault={noop}
            onCheckForUpdates={noop}
            onRecheck={noop}
            rechecking={false}
            onChanged={noop}
          />
        }
      />
    </div>
  )
}

export const overview = defineFixture({
  width: 860,
  render: () => <MapHarness initialSelectedId={null} />
})

export const serverSelected = defineFixture({
  width: 860,
  render: () => <MapHarness initialSelectedId="studio" />
})

export const narrowFallsBackToList = defineFixture({
  width: 480,
  render: () => <MapHarness initialSelectedId={null} />
})
