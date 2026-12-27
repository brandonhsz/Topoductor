import { expect, it } from 'vitest'
import { loadPushConfig } from './config.js'

const load = (poolMax: string) =>
  loadPushConfig({
    TOPO_PUSH_PUBLIC_URL: 'https://push.example.com',
    TOPO_PUSH_FCM_PROJECT_ID: 'example-project',
    TOPO_PUSH_DATABASE_POOL_MAX: poolMax
  })

it('refuses a pool too small to keep connections for session checks and requests', () => {
  expect(() => load('2')).toThrow('TOPO_PUSH_DATABASE_POOL_MAX')
  expect(load('3').databasePoolMax).toBe(3)
})

it('takes the edge address and its secret together or not at all', () => {
  const edge = (env: NodeJS.ProcessEnv) =>
    loadPushConfig({
      TOPO_PUSH_PUBLIC_URL: 'https://push.example.com',
      TOPO_PUSH_FCM_PROJECT_ID: 'example-project',
      ...env
    }).edge
  const TOPO_PUSH_EDGE_URL = 'https://edge.example.com'
  const TOPO_PUSH_EDGE_SECRET = 's'.repeat(32)
  expect(edge({})).toBeUndefined()
  expect(edge({ TOPO_PUSH_EDGE_URL: '', TOPO_PUSH_EDGE_SECRET: '' })).toBeUndefined()
  expect(() => edge({ TOPO_PUSH_EDGE_URL })).toThrow('together')
  expect(() => edge({ TOPO_PUSH_EDGE_SECRET })).toThrow('together')
  expect(() => edge({ TOPO_PUSH_EDGE_URL, TOPO_PUSH_EDGE_SECRET: 'short' })).toThrow()
  expect(edge({ TOPO_PUSH_EDGE_URL, TOPO_PUSH_EDGE_SECRET })).toEqual({
    origin: TOPO_PUSH_EDGE_URL,
    secret: TOPO_PUSH_EDGE_SECRET
  })
})
