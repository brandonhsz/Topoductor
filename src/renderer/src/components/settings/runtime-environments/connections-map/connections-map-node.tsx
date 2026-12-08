import { Laptop, Server, ServerCog, Smartphone } from 'lucide-react'
import { useIntlLocale, useTranslate, type Translate } from '@/i18n/use-translate'
import { formatUiRelativeTime } from '@/i18n/relative-time-format'
import { cn } from '@/lib/class-names'
import { LoadingSpinner } from '../../../ui/LoadingSpinner'
import type { ServerRowStatus } from '../../host-rows/ServerListRow'
import {
  linkedNodeNames,
  type ConnectionRoute,
  type ConnectionRouteKind,
  type ConnectionsMapGraph,
  type ConnectionsMapNode
} from './connections-map-graph'
import { MAP_NODE_HEADER_HEIGHT, MAP_ROUTE_LINE_HEIGHT } from './connections-map-layout'

const STATUS_DOT_CLASS: Record<ServerRowStatus['tone'], string> = {
  success: 'bg-status-success',
  warning: 'bg-status-warning',
  destructive: 'bg-destructive',
  muted: 'bg-muted-foreground'
}

export function routeKindLabel(kind: ConnectionRouteKind, t: Translate): string {
  switch (kind) {
    case 'ssh-tunnel':
      return t('auto.components.settings.connectionsMap.route.sshTunnel', 'SSH tunnel')
    case 'tailscale':
      return t('auto.components.settings.connectionsMap.route.tailscale', 'Tailscale')
    case 'lan':
      return t('auto.components.settings.connectionsMap.route.lan', 'Local network')
    case 'internet':
      return t('auto.components.settings.connectionsMap.route.internet', 'Internet')
    case 'loopback':
      return t('auto.components.settings.connectionsMap.route.loopback', 'This computer')
  }
}

export function NodeIcon({ node }: { node: ConnectionsMapNode }): React.JSX.Element {
  switch (node.kind) {
    case 'this-machine':
      return <Laptop className="size-4" />
    case 'phone':
      return <Smartphone className="size-4" />
    case 'external':
      return <ServerCog className="size-4" />
    case 'server':
      return <Server className="size-4" />
  }
}

export function useNodeSubtitle(now: number): (node: ConnectionsMapNode) => string {
  const t = useTranslate()
  const locale = useIntlLocale()
  return (node) => {
    switch (node.kind) {
      case 'this-machine':
        return t('auto.components.settings.serverList.thisComputer', 'This computer')
      case 'phone':
        return t('auto.components.settings.serverList.lastSeen', 'Last seen {{when}}', {
          when: formatUiRelativeTime(node.lastSeenAt - now, locale)
        })
      case 'external':
        return t('auto.components.settings.connectionsMap.notSavedHere', 'Not saved here')
      case 'server':
        // Servers always show their connection status instead.
        return ''
    }
  }
}

function RouteLine({
  route,
  status
}: {
  route: ConnectionRoute
  status: ServerRowStatus | undefined
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <span
      className={cn(
        'mx-1.5 flex items-center gap-2 rounded-sm px-1.5 text-2xs',
        route.inUse ? 'bg-accent text-foreground' : 'text-muted-foreground'
      )}
      style={{ height: MAP_ROUTE_LINE_HEIGHT }}
    >
      <span
        aria-hidden
        className={cn(
          'size-1.5 shrink-0 rounded-full',
          route.inUse && status ? STATUS_DOT_CLASS[status.tone] : 'bg-border'
        )}
      />
      <span className={cn('shrink-0', route.inUse && 'font-medium')}>
        {routeKindLabel(route.kind, t)}
      </span>
      <span className="min-w-0 flex-1 truncate text-right font-mono">{route.address}</span>
      {route.inUse ? (
        <span className="sr-only">
          {t('auto.components.settings.connectionsMap.routeInUse', 'In use')}
        </span>
      ) : null}
    </span>
  )
}

export function MapNodeButton({
  node,
  graph,
  rect,
  status,
  subtitle,
  selected,
  onSelect
}: {
  node: ConnectionsMapNode
  graph: ConnectionsMapGraph
  rect: { x: number; y: number; width: number; height: number }
  status: ServerRowStatus | undefined
  subtitle: string
  selected: boolean
  onSelect: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const linked = linkedNodeNames(graph, node.id)
  return (
    <button
      type="button"
      data-map-node={node.id}
      data-current={selected ? 'true' : undefined}
      aria-pressed={selected}
      onClick={onSelect}
      className={cn(
        'absolute flex flex-col overflow-hidden rounded-lg border bg-card text-left shadow-xs outline-none transition-colors hover:bg-accent/60 focus-visible:ring-2 focus-visible:ring-ring',
        node.kind === 'external' ? 'border-dashed border-border' : 'border-border',
        selected && 'border-ring bg-accent hover:bg-accent'
      )}
      style={{ left: rect.x, top: rect.y, width: rect.width, height: rect.height }}
    >
      <span
        className="flex w-full min-w-0 items-center gap-2.5 px-3"
        style={{ height: MAP_NODE_HEADER_HEIGHT }}
      >
        <span className="shrink-0 text-muted-foreground">
          <NodeIcon node={node} />
        </span>
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate text-xs font-medium">{node.name}</span>
          <span className="flex min-w-0 items-center gap-1.5 text-2xs text-muted-foreground">
            {status ? (
              status.busy ? (
                <LoadingSpinner className="size-2.5 shrink-0" />
              ) : (
                <span
                  aria-hidden
                  className={cn('size-1.5 shrink-0 rounded-full', STATUS_DOT_CLASS[status.tone])}
                />
              )
            ) : null}
            <span className={cn('truncate', status?.tone === 'destructive' && 'text-destructive')}>
              {status?.label ?? subtitle}
            </span>
          </span>
        </span>
      </span>
      {node.kind === 'server'
        ? node.routes.map((route) => <RouteLine key={route.id} route={route} status={status} />)
        : null}
      {linked.length > 0 ? (
        <span className="sr-only">
          {t('auto.components.settings.connectionsMap.linkedWith', 'Linked with {{names}}', {
            names: linked.join(', ')
          })}
        </span>
      ) : null}
    </button>
  )
}
