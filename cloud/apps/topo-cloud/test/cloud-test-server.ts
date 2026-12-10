import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeEach } from 'vitest'
import { closeDatabase } from '../src/database/topo-cloud-database'
import * as authorize from '../app/v1/desktop/auth/authorize/route'
import * as capabilities from '../app/v1/desktop/auth/capabilities/route'
import * as clients from '../app/v1/desktop/auth/clients/[clientId]/route'
import * as connectorToken from '../app/v1/desktop/auth/connector-token/route'
import * as logout from '../app/v1/desktop/auth/logout/route'
import * as org from '../app/v1/desktop/auth/org/route'
import * as profile from '../app/v1/desktop/auth/profile/route'
import * as refresh from '../app/v1/desktop/auth/refresh/route'
import * as session from '../app/v1/desktop/auth/session/route'
import * as serverSignInRequests from '../app/v1/server-sign-in/requests/route'
import * as serverSignInPoll from '../app/v1/server-sign-in/requests/poll/route'
import * as serverSignInClose from '../app/v1/server-sign-in/requests/close/route'
import * as webAuthorize from '../app/web/authorize/route'
import * as webServerSignIn from '../app/web/server-sign-in/route'
import * as webSignIn from '../app/web/sign-in/route'
import * as webSignOut from '../app/web/sign-out/route'
import * as webSignOutEverywhere from '../app/web/sign-out-everywhere/route'
import * as webSignUp from '../app/web/sign-up/route'

export const CLOUD_ORIGIN = 'http://cloud.test'

type RouteModule = {
  GET?: (request: Request, context: { params: Promise<Record<string, string>> }) => Promise<Response>
  POST?: (request: Request) => Promise<Response>
}

const ROUTES: Record<string, RouteModule> = {
  '/v1/desktop/auth/authorize': authorize,
  '/v1/desktop/auth/capabilities': capabilities,
  '/v1/desktop/auth/connector-token': connectorToken,
  '/v1/desktop/auth/logout': logout,
  '/v1/desktop/auth/org': org,
  '/v1/desktop/auth/profile': profile,
  '/v1/desktop/auth/refresh': refresh,
  '/v1/desktop/auth/session': session,
  '/v1/server-sign-in/requests': serverSignInRequests,
  '/v1/server-sign-in/requests/poll': serverSignInPoll,
  '/v1/server-sign-in/requests/close': serverSignInClose,
  '/web/authorize': webAuthorize,
  '/web/server-sign-in': webServerSignIn,
  '/web/sign-in': webSignIn,
  '/web/sign-out': webSignOut,
  '/web/sign-out-everywhere': webSignOutEverywhere,
  '/web/sign-up': webSignUp
}

/** A fetch that runs this app's route handlers in process, the way Next would call them. */
export const cloudFetch: typeof globalThis.fetch = async (input, init) => {
  const request = new Request(input instanceof URL ? input.toString() : input, init)
  const { pathname } = new URL(request.url)
  const client = /^\/v1\/desktop\/auth\/clients\/([^/]+)$/.exec(pathname)
  if (client?.[1] && request.method === 'GET' && clients.GET) {
    return clients.GET(request, {
      params: Promise.resolve({ clientId: decodeURIComponent(client[1]) })
    })
  }
  const route = ROUTES[pathname]
  const handler = request.method === 'GET' ? route?.GET : route?.POST
  if (!handler) {
    return new Response('Not Found', { status: 404 })
  }
  return handler(request, { params: Promise.resolve({}) })
}

/** A fresh SQLite database file per test, migrated on first use like a dev server. */
export function useFreshCloudDatabase(): void {
  const dir = mkdtempSync(join(tmpdir(), 'topo-cloud-test-'))
  let count = 0
  beforeEach(async () => {
    await closeDatabase()
    process.env.TURSO_DATABASE_URL = `file:${join(dir, `db-${count++}.sqlite`)}`
    delete process.env.TURSO_AUTH_TOKEN
    delete process.env.TOPO_CLOUD_PUBLIC_URL
  })
  afterAll(async () => {
    await closeDatabase()
    rmSync(dir, { recursive: true, force: true })
  })
}
