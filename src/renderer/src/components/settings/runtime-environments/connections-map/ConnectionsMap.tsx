import { useMemo, useState } from 'react'
import { useRuntimeStatusByEnvironmentId } from '@/store/slices/runtime-status/views/use-runtime-status-view'
import { runtimeHostStatusEntry } from '@/store/slices/runtime-status/views/runtime-host-status-entry'
import { useTranslate } from '@/i18n/use-translate'
import { usePairedMobileDevices } from '../../../mobile/paired-mobile-devices'
import { getTopodSshDeployment } from '../../../../../../shared/remote-runtime/host-catalog/runtime-environments'
import type { ServerRowStatus } from '../../host-rows/ServerListRow'
import { deriveRuntimeServerRowState } from '../server-rows/runtime-server-row-state'
import { getRuntimeServerStatusIndicator } from '../server-rows/runtime-server-row-presentation'
import {
  RuntimeServerList,
  RuntimeServerListRow,
  type RuntimeServerListProps
} from '../server-rows/runtime-server-list'
import { buildConnectionsMapGraph } from './connections-map-graph'
import { ConnectionsMapView } from './ConnectionsMapView'
import { usePairedEnvironmentReports } from './use-paired-environment-reports'
import { useThisMachineIdentity } from './use-this-machine-identity'

type ConnectionsMapProps = RuntimeServerListProps & {
  /** Phones pair with a desktop; a browser session has none of its own. */
  showPhones: boolean
}

export function ConnectionsMap({
  showPhones,
  ...listProps
}: ConnectionsMapProps): React.JSX.Element {
  const t = useTranslate()
  const { environments, detailsByEnvironmentId, managedCatalog } = listProps
  const runtimeStatusByEnvironmentId = useRuntimeStatusByEnvironmentId()
  const thisMachine = useThisMachineIdentity()
  const { devices } = usePairedMobileDevices({ enabled: showPhones })
  const [selectedId, setSelectedId] = useState<string | null>(null)

  const rowStates = useMemo(
    () =>
      new Map(
        environments.map((environment) => [
          environment.id,
          deriveRuntimeServerRowState(
            environment,
            detailsByEnvironmentId[environment.id],
            runtimeHostStatusEntry(runtimeStatusByEnvironmentId, environment.id),
            t
          )
        ])
      ),
    [environments, detailsByEnvironmentId, runtimeStatusByEnvironmentId, t]
  )
  const reachableIds = environments
    .filter((environment) => rowStates.get(environment.id)?.isReachable)
    .map((environment) => environment.id)
  const reports = usePairedEnvironmentReports(reachableIds)

  const statuses = useMemo(() => {
    const result: Record<string, ServerRowStatus> = {}
    for (const environment of environments) {
      const row = rowStates.get(environment.id)
      if (!row) {
        continue
      }
      result[environment.id] = getRuntimeServerStatusIndicator(
        {
          connectionState: row.connectionState,
          accessRevoked: row.accessRevoked,
          compatibilityBlocked: row.compatibilityBlocked,
          probeFailed: row.probeFailed,
          connecting: listProps.connectingIds.has(environment.id),
          disconnecting: listProps.disconnectingId === environment.id,
          remoteUpdate: listProps.remoteServerUpdates.get(environment.id)
        },
        t
      )
    }
    return result
  }, [
    environments,
    rowStates,
    listProps.connectingIds,
    listProps.disconnectingId,
    listProps.remoteServerUpdates,
    t
  ])

  const graph = useMemo(
    () =>
      buildConnectionsMapGraph({
        thisMachine: {
          name:
            thisMachine.name ??
            t('auto.components.settings.serverList.thisComputer', 'This computer'),
          runtimeId: thisMachine.runtimeId
        },
        environments: environments.map((environment) => {
          const deployment = getTopodSshDeployment(environment)
          const label = deployment
            ? managedCatalog.targets.find((target) => target.id === deployment.sshTargetId)?.label
            : rowStates.get(environment.id)?.title
          return label ? { ...environment, name: label } : environment
        }),
        reports,
        phones: showPhones ? devices : [],
        sshTargetLabel: (id) => managedCatalog.targets.find((target) => target.id === id)?.label
      }),
    [thisMachine, environments, reports, showPhones, devices, managedCatalog.targets, rowStates, t]
  )

  return (
    <ConnectionsMapView
      graph={graph}
      statuses={statuses}
      selectedId={selectedId}
      onSelect={(id) => setSelectedId((current) => (current === id ? null : id))}
      renderServerDetails={(environment) => (
        <RuntimeServerListRow
          {...listProps}
          // The graph renames nodes for display; the row needs the saved record.
          environment={environments.find((entry) => entry.id === environment.id) ?? environment}
        />
      )}
      narrowFallback={<RuntimeServerList {...listProps} />}
    />
  )
}
