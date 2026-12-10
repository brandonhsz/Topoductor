import { jsonEndpoint } from '../http/json-endpoint'
import { linearConfig, linearOffResponse, type LinearConfig } from './linear-config'
import { linearPage } from './linear-browser-pages'

/** A Linear JSON route: a bare 404 while Linear is off, else jsonEndpoint with the config. */
export function linearEndpoint<Context = unknown>(
  handler: (config: LinearConfig, request: Request, context: Context) => Promise<unknown>
): (request: Request, context: Context) => Promise<Response> {
  return async (request, context) => {
    const config = linearConfig()
    return config
      ? jsonEndpoint<Context>((req, ctx) => handler(config, req, ctx))(request, context)
      : linearOffResponse()
  }
}

/** A Linear page a browser lands on: a plain page for every failure, never JSON. */
export function linearPageEndpoint(
  handler: (config: LinearConfig, request: Request) => Promise<Response>
): (request: Request) => Promise<Response> {
  return async (request) => {
    const config = linearConfig()
    if (!config) {
      return linearPage('Linear isn’t set up', 'This Topo Cloud has no Linear app yet.', undefined, 404)
    }
    try {
      return await handler(config, request)
    } catch (error) {
      console.error('[linear] page failed', error)
      return linearPage('Something went wrong', 'Go back to Topo and try again.', undefined, 500)
    }
  }
}
