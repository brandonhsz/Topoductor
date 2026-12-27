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
