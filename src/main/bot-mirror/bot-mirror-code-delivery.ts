import {
  readServerRepos,
  selectMatchingServerRepo
} from '../../shared/repository/server-repo-match'
import type { TopoRuntimeService } from '../runtime/topo-runtime'
import { sendSnapshot } from '../../shared/code-handoff/code-send'
import type { BotMirrorCode } from './bot-mirror-sender'

type HostCall = (
  method: string,
  params: Record<string, unknown>,
  timeoutMs?: number
) => Promise<unknown>

/** Sends one of the bot's workspaces to the same project on another host. */
export async function deliverBotCode(
  runtime: TopoRuntimeService,
  call: HostCall,
  code: BotMirrorCode
): Promise<void> {
  const local = runtime.parts.catalog.listRepos().find((repo) => repo.id === code.repoId)
  if (!local) {
    return
  }
  const selected = selectMatchingServerRepo(local, readServerRepos(await call('repo.list', {})))
  if (!('repo' in selected)) {
    throw new Error(`no single project there matches ${local.displayName}`)
  }
  await sendSnapshot(call, `id:${selected.repo.id}`, code.snapshot, code.label)
}
