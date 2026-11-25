import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import type { ServerRowStatus } from '../../host-rows/ServerListRow'
import type { PublicKnownRuntimeEnvironment } from '../../../../../../shared/remote-runtime/host-catalog/runtime-environments'
import type { ConnectionsMapGraph } from './connections-map-graph'
import {
  layoutConnectionsMap,
  type ConnectionsMapLayout,
  type MapEdgePath
} from './connections-map-layout'
import { MapNodeButton, useNodeSubtitle } from './connections-map-node'
import { NodeDetails } from './connections-map-node-details'

export type ConnectionsMapViewProps = {
  graph: ConnectionsMapGraph
  /** Status per saved server, keyed by environment id. */
  statuses: Readonly<Record<string, ServerRowStatus>>
  selectedId: string | null
  onSelect: (nodeId: string) => void
  renderServerDetails: (environment: PublicKnownRuntimeEnvironment) => React.ReactNode
  /** Shown instead of the map when the pane is too narrow for it. */
  narrowFallback: React.ReactNode
  now?: number
}

function edgeClassName(path: MapEdgePath, connected: boolean, highlighted: boolean): string {
  if (highlighted) {
    return 'stroke-foreground'
  }
  if (path.edge.kind === 'route') {
    return connected ? 'stroke-muted-foreground' : 'stroke-muted-foreground/50'
  }
  return 'stroke-muted-foreground/70'
}

function edgeDashArray(path: MapEdgePath, connected: boolean): string | undefined {
  if (path.edge.kind === 'federation') {
    return '2 4'
  }
  return path.edge.kind === 'route' && !connected ? '4 4' : undefined
}

function MapEdges({
  layout,
  statuses,
  selectedId
}: {
  layout: ConnectionsMapLayout
  statuses: Readonly<Record<string, ServerRowStatus>>
  selectedId: string | null
}): React.JSX.Element {
  return (
    <svg
      aria-hidden
      className="pointer-events-none absolute inset-0 overflow-visible"
      width={layout.width}
      height={layout.height}
    >
      {layout.paths.map((path) => {
        const connected = statuses[path.edge.to]?.tone === 'success'
        const highlighted = path.edge.from === selectedId || path.edge.to === selectedId
        return (
          <path
            key={path.edge.id}
            d={path.d}
            fill="none"
            strokeWidth={highlighted ? 1.5 : 1}
            strokeDasharray={edgeDashArray(path, connected)}
            className={edgeClassName(path, connected, highlighted)}
          />
        )
      })}
    </svg>
  )
}

function MapLegend(): React.JSX.Element {
  const t = useTranslate()
  const items: { dash?: string; label: string }[] = [
    { label: t('auto.components.settings.connectionsMap.legend.connected', 'Connected route') },
    {
      dash: '4 4',
      label: t('auto.components.settings.connectionsMap.legend.notConnected', 'Not connected')
    },
    {
      dash: '2 4',
      label: t('auto.components.settings.connectionsMap.legend.paired', 'Server pairs with server')
    }
  ]
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-2xs text-muted-foreground">
      {items.map((item) => (
        <span key={item.label} className="flex items-center gap-1.5">
          <svg aria-hidden width="20" height="4" className="stroke-muted-foreground">
            <line x1="0" y1="2" x2="20" y2="2" strokeDasharray={item.dash} />
          </svg>
          {item.label}
        </span>
      ))}
    </div>
  )
}

function moveFocus(container: HTMLElement | null, key: string): boolean {
  const delta =
    key === 'ArrowDown' || key === 'ArrowRight'
      ? 1
      : key === 'ArrowUp' || key === 'ArrowLeft'
        ? -1
        : 0
  if (!container || delta === 0) {
    return false
  }
  const nodes: HTMLElement[] = [...container.querySelectorAll<HTMLElement>('[data-map-node]')]
  const active = document.activeElement
  const index = active instanceof HTMLElement ? nodes.indexOf(active) : -1
  const next = nodes[(index + delta + nodes.length) % nodes.length]
  next?.focus()
  return Boolean(next)
}

export function ConnectionsMapView({
  graph,
  statuses,
  selectedId,
  onSelect,
  renderServerDetails,
  narrowFallback,
  now
}: ConnectionsMapViewProps): React.JSX.Element {
  const t = useTranslate()
  const [openedAt] = useState(() => Date.now())
  const containerRef = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState<number | null>(null)
  const subtitleOf = useNodeSubtitle(now ?? openedAt)

  useLayoutEffect(() => {
    const element = containerRef.current
    if (!element) {
      return
    }
    setWidth(element.clientWidth)
    const observer = new ResizeObserver(([entry]) => {
      if (entry) {
        setWidth(Math.floor(entry.contentRect.width))
      }
    })
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  const layout = useMemo(
    () => (width === null ? null : layoutConnectionsMap(graph, width)),
    [graph, width]
  )
  const selected = graph.nodes.find((node) => node.id === selectedId) ?? null

  return (
    <div ref={containerRef} className="space-y-3">
      {width !== null && !layout ? (
        narrowFallback
      ) : layout ? (
        <>
          <div
            role="group"
            aria-label={t('auto.components.settings.connectionsMap.label', 'Connections map')}
            className="relative rounded-lg border border-border bg-background px-0 py-6"
            onKeyDown={(event) => {
              if (moveFocus(event.currentTarget, event.key)) {
                event.preventDefault()
              }
            }}
          >
            <div className="relative" style={{ height: layout.height }}>
              <MapEdges layout={layout} statuses={statuses} selectedId={selectedId} />
              {graph.nodes.map((node) => {
                const rect = layout.rects.get(node.id)
                return rect ? (
                  <MapNodeButton
                    key={node.id}
                    node={node}
                    graph={graph}
                    rect={rect}
                    status={statuses[node.id]}
                    subtitle={subtitleOf(node)}
                    selected={node.id === selectedId}
                    onSelect={() => onSelect(node.id)}
                  />
                ) : null
              })}
            </div>
          </div>
          <MapLegend />
          {selected ? (
            <NodeDetails
              node={selected}
              graph={graph}
              subtitle={subtitleOf(selected)}
              renderServerDetails={renderServerDetails}
            />
          ) : (
            <p className="text-xs text-muted-foreground">
              {t(
                'auto.components.settings.connectionsMap.selectHint',
                'Select a machine to see its details and actions.'
              )}
            </p>
          )}
        </>
      ) : null}
    </div>
  )
}
