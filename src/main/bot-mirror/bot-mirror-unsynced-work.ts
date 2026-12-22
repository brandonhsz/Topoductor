// A host that comes back to find its turn taken keeps what it changed since the last copy on a branch
// of its own; the work goes on from the other host's copy, and nothing here is overwritten.
import type { Bot } from '../../shared/bot-types'
import type { TopoRuntimeService } from '../runtime/topo-runtime'
import { gitExecFileAsync } from '../git/command-runner/git-exec-file'
import type { BotMirrorRecord } from './bot-mirror-records'
import { readBotCode } from './bot-mirror-runtime-reads'
import { unsyncedBranchName } from './bot-mirror-takeover'

/** The branches made, as `repo: branch`. */
export async function keepUnsyncedWork(
  runtime: TopoRuntimeService,
  bot: Bot,
  record: BotMirrorRecord,
  hostLabel: string
): Promise<string[]> {
  const kept: string[] = []
  for (const work of await readBotCode(runtime, bot, record.mirrorId)) {
    if (work.snapshot.uncommitted.length === 0) {
      continue
    }
    const branch = unsyncedBranchName(hostLabel, work.branch, new Date())
    await gitExecFileAsync(['branch', '--force', branch, work.snapshot.commit], {
      cwd: work.snapshot.root
    })
    kept.push(`${work.repo}: ${branch}`)
  }
  return kept
}
