import { describe, expect, it } from 'vitest'
import type { PublicKnownRuntimeEnvironment } from '../../../../../../shared/remote-runtime/host-catalog/runtime-environments'
import {
  buildConnectionsMapGraph,
  classifyConnectionRoutes,
  linkedNodeNames,
  THIS_MACHINE_NODE_ID,
  type ConnectionsMapInput
} from './connections-map-graph'
import { layoutConnectionsMap, minimumMapWidth } from './connections-map-layout'
import { toPairedEnvironmentsReport } from './use-paired-environment-reports'

function server(
  id: string,
  endpoints: string[],
  overrides: Partial<PublicKnownRuntimeEnvironment> = {}
): PublicKnownRuntimeEnvironment {
  return {
    id,
    name: `Server ${id}`,
    createdAt: 1,
    updatedAt: 1,
    lastUsedAt: null,
    runtimeId: `runtime-${id}`,
    hostKeyFingerprint: `key-${id}`,
    endpoints: endpoints.map((endpoint, index) => ({
      id: `${id}-ws-${index}`,
      kind: 'websocket' as const,
      label: 'WebSocket',
      endpoint
    })),
    preferredEndpointId: `${id}-ws-0`,
    ...overrides
  }
}

function input(overrides: Partial<ConnectionsMapInput> = {}): ConnectionsMapInput {
  return {
    thisMachine: { name: 'Laptop', runtimeId: 'runtime-local' },
    environments: [],
    reports: {},
    phones: [],
    ...overrides
  }
}

describe('classifyConnectionRoutes', () => {
  it('names each endpoint by network and marks the preferred one in use', () => {
    const routes = classifyConnectionRoutes(
      server('a', ['ws://100.101.102.103:6768', 'ws://192.168.1.20:6768', 'wss://box.example.com'])
    )
    expect(routes).toEqual([
      { id: 'a-ws-0', kind: 'tailscale', address: '100.101.102.103:6768', inUse: true },
      { id: 'a-ws-1', kind: 'lan', address: '192.168.1.20:6768', inUse: false },
      { id: 'a-ws-2', kind: 'internet', address: 'box.example.com', inUse: false }
    ])
  })

  it('reads a loopback endpoint on a tunneled server as its SSH tunnel, named by the SSH host', () => {
    const environment = server('a', ['ws://127.0.0.1:49152', 'ws://10.0.0.4:6768'], {
      connectionDependency: 'ssh-tunnel',
      sshAccess: {
        sshTargetId: 'target-1',
        sshTargetGeneration: 1,
        localPort: 49152,
        remotePort: 6768,
        endpointId: 'a-ws-0',
        previousPreferredEndpointId: 'a-ws-1'
      }
    })
    const routes = classifyConnectionRoutes(environment, (id) =>
      id === 'target-1' ? 'devbox' : undefined
    )
    expect(routes.map((route) => [route.kind, route.address, route.inUse])).toEqual([
      ['ssh-tunnel', 'devbox', true],
      ['lan', '10.0.0.4:6768', false]
    ])
  })

  it('keeps an untunneled loopback endpoint as this computer', () => {
    expect(classifyConnectionRoutes(server('a', ['ws://localhost:6768']))[0]?.kind).toBe('loopback')
  })
})

describe('buildConnectionsMapGraph', () => {
  it('links this computer to every saved server and every paired phone', () => {
    const graph = buildConnectionsMapGraph(
      input({
        environments: [server('a', ['ws://10.0.0.2:6768']), server('b', ['ws://10.0.0.3:6768'])],
        phones: [{ deviceId: 'p1', name: 'Pixel', lastSeenAt: 5 }]
      })
    )
    expect(graph.nodes.map((node) => [node.kind, node.id])).toEqual([
      ['this-machine', THIS_MACHINE_NODE_ID],
      ['phone', 'phone:p1'],
      ['server', 'a'],
      ['server', 'b']
    ])
    expect(graph.edges.map((edge) => [edge.kind, edge.from, edge.to])).toEqual([
      ['phone', 'phone:p1', THIS_MACHINE_NODE_ID],
      ['route', THIS_MACHINE_NODE_ID, 'a'],
      ['route', THIS_MACHINE_NODE_ID, 'b']
    ])
  })

  it('links servers that report each other by host key, folding both directions into one edge', () => {
    const a = server('a', ['ws://10.0.0.2:6768'])
    const b = server('b', ['ws://10.0.0.3:6768'])
    const graph = buildConnectionsMapGraph(
      input({
        environments: [a, b],
        reports: {
          a: {
            kind: 'reported',
            environments: [
              { id: 'x', name: 'B there', runtimeId: null, hostKeyFingerprint: 'key-b' }
            ]
          },
          b: {
            kind: 'reported',
            environments: [{ id: 'y', name: 'A there', runtimeId: 'runtime-a' }]
          }
        }
      })
    )
    const federation = graph.edges.filter((edge) => edge.kind === 'federation')
    expect(federation).toEqual([
      { id: 'federation:a->b', kind: 'federation', from: 'a', to: 'b', mutual: true }
    ])
    expect(linkedNodeNames(graph, 'a')).toEqual(['Laptop', 'Server b'])
  })

  it('marks the route edge mutual when a server dials this computer back', () => {
    const graph = buildConnectionsMapGraph(
      input({
        environments: [server('a', ['ws://10.0.0.2:6768'])],
        reports: {
          a: {
            kind: 'reported',
            environments: [{ id: 'me', name: 'My laptop', runtimeId: 'runtime-local' }]
          }
        }
      })
    )
    expect(graph.edges).toEqual([
      {
        id: `route:${THIS_MACHINE_NODE_ID}->a`,
        kind: 'route',
        from: THIS_MACHINE_NODE_ID,
        to: 'a',
        mutual: true
      }
    ])
  })

  it('adds one node for a machine only servers pair with, shared by every server reporting it', () => {
    const entry = { id: 'z', name: 'GPU box', runtimeId: 'runtime-gpu' }
    const graph = buildConnectionsMapGraph(
      input({
        environments: [server('a', ['ws://10.0.0.2:6768']), server('b', ['ws://10.0.0.3:6768'])],
        reports: {
          a: { kind: 'reported', environments: [entry] },
          b: { kind: 'reported', environments: [{ ...entry, id: 'other-id' }] }
        }
      })
    )
    const externals = graph.nodes.filter((node) => node.kind === 'external')
    expect(externals).toEqual([
      {
        kind: 'external',
        id: 'external:runtime:runtime-gpu',
        name: 'GPU box',
        pairedFromIds: ['a', 'b']
      }
    ])
    expect(
      graph.edges.filter((edge) => edge.to === 'external:runtime:runtime-gpu').map((e) => e.from)
    ).toEqual(['a', 'b'])
  })

  it('draws no links for servers that are unsupported or unreachable', () => {
    const graph = buildConnectionsMapGraph(
      input({
        environments: [server('a', ['ws://10.0.0.2:6768']), server('b', ['ws://10.0.0.3:6768'])],
        reports: { a: { kind: 'unsupported' }, b: { kind: 'unavailable' } }
      })
    )
    expect(graph.edges.every((edge) => edge.kind === 'route')).toBe(true)
  })
})

describe('toPairedEnvironmentsReport', () => {
  it('treats an unknown method as an older server', () => {
    expect(
      toPairedEnvironmentsReport({
        id: 'x',
        ok: false,
        error: { code: 'method_not_found', message: 'Unknown method' },
        _meta: { runtimeId: 'r' }
      })
    ).toEqual({ kind: 'unsupported' })
  })

  it('treats other failures and malformed answers as unavailable', () => {
    expect(
      toPairedEnvironmentsReport({
        id: 'x',
        ok: false,
        error: { code: 'timeout', message: 'Timed out' },
        _meta: { runtimeId: 'r' }
      })
    ).toEqual({ kind: 'unavailable' })
    expect(
      toPairedEnvironmentsReport({
        id: 'x',
        ok: true,
        result: { environments: 'nope' },
        _meta: { runtimeId: 'r' }
      })
    ).toEqual({ kind: 'unavailable' })
  })

  it('parses a reported list', () => {
    expect(
      toPairedEnvironmentsReport({
        id: 'x',
        ok: true,
        result: { environments: [{ id: 'a', name: 'A', runtimeId: null }] },
        _meta: { runtimeId: 'r' }
      })
    ).toEqual({ kind: 'reported', environments: [{ id: 'a', name: 'A', runtimeId: null }] })
  })
})

describe('layoutConnectionsMap', () => {
  const graph = buildConnectionsMapGraph(
    input({
      environments: [
        server('a', ['ws://100.101.102.103:6768', 'ws://192.168.1.20:6768']),
        server('b', ['ws://10.0.0.3:6768'])
      ],
      phones: [{ deviceId: 'p1', name: 'Pixel', lastSeenAt: 5 }],
      reports: {
        a: {
          kind: 'reported',
          environments: [{ id: 'x', name: 'B', runtimeId: null, hostKeyFingerprint: 'key-b' }]
        }
      }
    })
  )

  it('falls back when the container is narrower than the map', () => {
    expect(layoutConnectionsMap(graph, minimumMapWidth(graph) - 1)).toBeNull()
    expect(layoutConnectionsMap(graph, minimumMapWidth(graph))).not.toBeNull()
  })

  it('places phones, this computer and servers in left-to-right columns without overlap', () => {
    const layout = layoutConnectionsMap(graph, 800)!
    const phone = layout.rects.get('phone:p1')!
    const local = layout.rects.get(THIS_MACHINE_NODE_ID)!
    const a = layout.rects.get('a')!
    const b = layout.rects.get('b')!
    expect(phone.x).toBeLessThan(local.x)
    expect(local.x).toBeLessThan(a.x)
    expect(a.x).toBe(b.x)
    expect(a.y + a.height).toBeLessThanOrEqual(b.y)
    expect(a.height).toBeGreaterThan(b.height)
    expect(layout.paths).toHaveLength(graph.edges.length)
  })

  it('lands the route edge on the server’s in-use route line', () => {
    const layout = layoutConnectionsMap(graph, 800)!
    const a = layout.rects.get('a')!
    const route = layout.paths.find((path) => path.edge.id === `route:${THIS_MACHINE_NODE_ID}->a`)!
    const endY = Number(route.d.trim().split(/[ ,]+/).at(-1))
    expect(endY).toBeGreaterThan(a.y + 52)
    expect(endY).toBeLessThan(a.y + 52 + 22)
  })
})
