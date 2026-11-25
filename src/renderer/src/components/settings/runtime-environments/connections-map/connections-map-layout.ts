import type {
  ConnectionsMapEdge,
  ConnectionsMapGraph,
  ConnectionsMapNode
} from './connections-map-graph'

export const MAP_NODE_HEADER_HEIGHT = 52
export const MAP_ROUTE_LINE_HEIGHT = 22
const MAP_NODE_BOTTOM_PADDING = 8
const SIDE_COLUMN_WIDTH = 188
const SERVER_COLUMN_MIN_WIDTH = 208
const SERVER_COLUMN_MAX_WIDTH = 300
const COLUMN_GAP = 48
const ROW_GAP = 16
/** Room right of the server column for arcs between servers. */
const ARC_MARGIN = 48

export type MapRect = { x: number; y: number; width: number; height: number }

export type MapEdgePath = { edge: ConnectionsMapEdge; d: string }

export type ConnectionsMapLayout = {
  width: number
  height: number
  rects: Map<string, MapRect>
  paths: MapEdgePath[]
}

export function mapNodeHeight(node: ConnectionsMapNode): number {
  const routes = node.kind === 'server' ? node.routes.length : 0
  return (
    MAP_NODE_HEADER_HEIGHT + routes * MAP_ROUTE_LINE_HEIGHT + (routes ? MAP_NODE_BOTTOM_PADDING : 0)
  )
}

/** The map's columns: phones, this computer, then saved servers followed by machines only they pair with. */
function columnsOf(graph: ConnectionsMapGraph): ConnectionsMapNode[][] {
  const phones = graph.nodes.filter((node) => node.kind === 'phone')
  const center = graph.nodes.filter((node) => node.kind === 'this-machine')
  const servers = graph.nodes.filter((node) => node.kind === 'server' || node.kind === 'external')
  return [phones, center, servers].filter((column) => column.length > 0)
}

/** Narrowest container that fits the map; below it the list reads better. */
export function minimumMapWidth(graph: ConnectionsMapGraph): number {
  const columns = columnsOf(graph)
  return (
    (columns.length - 1) * (SIDE_COLUMN_WIDTH + COLUMN_GAP) + SERVER_COLUMN_MIN_WIDTH + ARC_MARGIN
  )
}

/** Deterministic column layout; null when the container is too narrow for a readable map. */
export function layoutConnectionsMap(
  graph: ConnectionsMapGraph,
  containerWidth: number
): ConnectionsMapLayout | null {
  if (containerWidth < minimumMapWidth(graph)) {
    return null
  }
  const columns = columnsOf(graph)
  const sideWidth = (columns.length - 1) * (SIDE_COLUMN_WIDTH + COLUMN_GAP)
  const lastWidth = Math.min(SERVER_COLUMN_MAX_WIDTH, containerWidth - sideWidth - ARC_MARGIN)
  const contentWidth = sideWidth + lastWidth + ARC_MARGIN
  const offsetX = Math.floor((containerWidth - contentWidth) / 2)
  const columnHeights = columns.map(
    (column) =>
      column.reduce((sum, node) => sum + mapNodeHeight(node), 0) + (column.length - 1) * ROW_GAP
  )
  const height = Math.max(...columnHeights)
  const rects = new Map<string, MapRect>()
  columns.forEach((column, columnIndex) => {
    const isLast = columnIndex === columns.length - 1
    const x = offsetX + columnIndex * (SIDE_COLUMN_WIDTH + COLUMN_GAP)
    let y = Math.floor((height - columnHeights[columnIndex]!) / 2)
    for (const node of column) {
      const nodeHeight = mapNodeHeight(node)
      rects.set(node.id, {
        x,
        y,
        width: isLast ? lastWidth : SIDE_COLUMN_WIDTH,
        height: nodeHeight
      })
      y += nodeHeight + ROW_GAP
    }
  })
  const nodesById = new Map(graph.nodes.map((node) => [node.id, node]))
  const paths = graph.edges.flatMap((edge): MapEdgePath[] => {
    const from = rects.get(edge.from)
    const to = rects.get(edge.to)
    if (!from || !to) {
      return []
    }
    return [{ edge, d: edgePath(edge, from, to, nodesById.get(edge.to)) }]
  })
  return { width: containerWidth, height, rects, paths }
}

function headerCenter(rect: MapRect): number {
  return rect.y + MAP_NODE_HEADER_HEIGHT / 2
}

/** The y of the route this computer dials, so the edge lands on the highlighted line. */
function inUseRouteCenter(rect: MapRect, node: ConnectionsMapNode | undefined): number {
  if (node?.kind !== 'server') {
    return headerCenter(rect)
  }
  const index = node.routes.findIndex((route) => route.inUse)
  return index === -1
    ? headerCenter(rect)
    : rect.y + MAP_NODE_HEADER_HEIGHT + index * MAP_ROUTE_LINE_HEIGHT + MAP_ROUTE_LINE_HEIGHT / 2
}

function edgePath(
  edge: ConnectionsMapEdge,
  from: MapRect,
  to: MapRect,
  toNode: ConnectionsMapNode | undefined
): string {
  // Same column: an arc bulging right of the column, sized to the vertical distance.
  if (from.x === to.x) {
    const x = from.x + from.width
    const y1 = headerCenter(from)
    const y2 = headerCenter(to)
    const bulge = Math.min(ARC_MARGIN - 8, 16 + Math.abs(y2 - y1) / 6)
    return `M ${x} ${y1} C ${x + bulge} ${y1}, ${x + bulge} ${y2}, ${x} ${y2}`
  }
  const leftToRight = from.x < to.x
  const [left, right] = leftToRight ? [from, to] : [to, from]
  const x1 = left.x + left.width
  const x2 = right.x
  const rightY = edge.kind === 'route' ? inUseRouteCenter(right, toNode) : headerCenter(right)
  const leftY = left.height > MAP_NODE_HEADER_HEIGHT ? headerCenter(left) : left.y + left.height / 2
  const mid = (x1 + x2) / 2
  return `M ${x1} ${leftY} C ${mid} ${leftY}, ${mid} ${rightY}, ${x2} ${rightY}`
}
