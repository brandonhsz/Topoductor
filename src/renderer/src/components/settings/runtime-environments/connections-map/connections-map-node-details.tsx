import { useTranslate, type Translate } from '@/i18n/use-translate'
import { ServerListRow } from '../../host-rows/ServerListRow'
import type { PublicKnownRuntimeEnvironment } from '../../../../../../shared/remote-runtime/host-catalog/runtime-environments'
import {
  linkedNodeNames,
  type ConnectionsMapGraph,
  type ConnectionsMapNode
} from './connections-map-graph'
import { NodeIcon } from './connections-map-node'

export function NodeDetails({
  node,
  graph,
  subtitle,
  renderServerDetails
}: {
  node: ConnectionsMapNode
  graph: ConnectionsMapGraph
  subtitle: string
  renderServerDetails: (environment: PublicKnownRuntimeEnvironment) => React.ReactNode
}): React.JSX.Element {
  const t = useTranslate()
  const linked = linkedNodeNames(graph, node.id)
  const linkLine = describeLinks(node, graph, linked, t)
  return (
    <div className="rounded-lg border border-border bg-card">
      {node.kind === 'server' ? (
        renderServerDetails(node.environment)
      ) : (
        <ServerListRow
          name={node.name}
          icon={<NodeIcon node={node} />}
          meta={<span className="truncate">{subtitle}</span>}
          status={null}
        />
      )}
      {linkLine ? (
        <p className="border-t border-border px-4 py-2 pl-11 text-xs text-muted-foreground">
          {linkLine}
        </p>
      ) : null}
    </div>
  )
}

function describeLinks(
  node: ConnectionsMapNode,
  graph: ConnectionsMapGraph,
  linked: string[],
  t: Translate
): string | null {
  switch (node.kind) {
    case 'server': {
      const report = node.report
      if (report?.kind === 'unsupported') {
        return t(
          'auto.components.settings.connectionsMap.reportUnsupported',
          'Update this server to see which servers it pairs with.'
        )
      }
      if (report?.kind !== 'reported') {
        return null
      }
      const paired = graph.edges
        .filter(
          (edge) =>
            edge.kind === 'federation' &&
            (edge.from === node.id || (edge.to === node.id && edge.mutual))
        )
        .map(
          (edge) =>
            graph.nodes.find((other) => other.id === (edge.from === node.id ? edge.to : edge.from))
              ?.name
        )
        .filter((name): name is string => Boolean(name))
      const dialsBack = graph.edges.some(
        (edge) => edge.kind === 'route' && edge.to === node.id && edge.mutual
      )
      const names = dialsBack
        ? [t('auto.components.settings.serverList.thisComputer', 'This computer'), ...paired]
        : paired
      return names.length > 0
        ? t('auto.components.settings.connectionsMap.pairsWith', 'Pairs with {{names}}', {
            names: names.join(', ')
          })
        : t('auto.components.settings.connectionsMap.pairsWithNone', 'Pairs with no other servers')
    }
    case 'external':
      return t(
        'auto.components.settings.connectionsMap.externalPairedFrom',
        'Paired with {{names}}. Not saved on this computer.',
        { names: linked.join(', ') }
      )
    case 'this-machine':
    case 'phone':
      return linked.length > 0
        ? t('auto.components.settings.connectionsMap.linkedWith', 'Linked with {{names}}', {
            names: linked.join(', ')
          })
        : null
  }
}
