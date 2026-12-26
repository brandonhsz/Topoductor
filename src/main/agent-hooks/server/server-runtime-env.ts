import { join } from 'node:path'
import {
  getEndpointFileName,
  writeEndpointFile
} from '../../../shared/agent-hook-listener/transport/endpoint-publication'
import {
  TOPO_HOOK_PROTOCOL_VERSION,
  TOPO_HOOK_RAW_JSON_TRANSPORT
} from '../../../shared/agent-hook-listener/configuration/agent-hook-types'

/** How agents in this host's terminals reach the hook server: their environment, and the endpoint file it names. */
export class HookServerRuntimeEnv {
  private dir: string | null = null
  private filePath: string | null = null
  private written = false

  constructor(
    private readonly host: {
      transport: () => { port: number; token: string; env: string }
      statusHooksEnabled: () => boolean
    }
  ) {}

  buildPtyEnv(awaitingHookDecision = false): Record<string, string> {
    const { port, token, env: hookEnv } = this.host.transport()
    if ((!this.host.statusHooksEnabled() && !awaitingHookDecision) || port <= 0 || !token) {
      return {}
    }
    const env: Record<string, string> = {
      TOPO_AGENT_HOOK_PORT: String(port),
      TOPO_AGENT_HOOK_TOKEN: token,
      TOPO_AGENT_HOOK_ENV: hookEnv,
      TOPO_AGENT_HOOK_VERSION: TOPO_HOOK_PROTOCOL_VERSION,
      TOPO_AGENT_HOOK_OPENCODE_TUI: '1',
      TOPO_AGENT_HOOK_TRANSPORT: TOPO_HOOK_RAW_JSON_TRANSPORT
    }
    // Hooks read the endpoint on invocation; dev instances must not steal each other's hooks.
    if (this.written && this.filePath) {
      env.TOPO_AGENT_HOOK_ENDPOINT = this.filePath
    }
    return env
  }

  get endpointDir(): string | null {
    return this.dir
  }

  get endpointFilePath(): string | null {
    return this.filePath
  }

  writeEndpointFile(): void {
    if (!this.dir || !this.filePath) {
      return
    }
    this.written = false
    const ok = writeEndpointFile(this.dir, this.filePath, {
      ...this.host.transport(),
      version: TOPO_HOOK_PROTOCOL_VERSION,
      openCodeTui: true,
      transport: TOPO_HOOK_RAW_JSON_TRANSPORT
    })
    this.written = ok
  }

  /** Returns the endpoint directory. */
  configureEndpointPaths(userDataPath: string, endpointNamespace?: string): string {
    // Dev endpoints are per instance; packaged endpoints stay stable for PTY reconnect.
    this.dir = endpointNamespace
      ? join(userDataPath, 'agent-hooks', endpointNamespace)
      : join(userDataPath, 'agent-hooks')
    this.filePath = join(this.dir, getEndpointFileName())
    return this.dir
  }

  /** Stops offering the file to new terminals; the file itself stays on disk. */
  withdrawEndpointFile(): void {
    this.written = false
  }

  reset(): void {
    this.dir = null
    this.filePath = null
    this.written = false
  }
}
