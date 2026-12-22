// What a host tells the bot when it goes on from another host's step, and what it keeps of the work a
// returning host did while nobody could see it.
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import {
  BotMirrorStateSchema,
  type BotMirrorState
} from '../../shared/bot-mirror/bot-mirror-contract'

export async function readCopiedState(stateFolder: string): Promise<BotMirrorState | null> {
  try {
    return BotMirrorStateSchema.parse(
      JSON.parse(await readFile(join(stateFolder, 'state.json'), 'utf8'))
    )
  } catch {
    return null
  }
}

/** The first message of the bot's turn on this host. */
export function takeoverMessage(input: {
  from: string
  here: string
  asked: boolean
  state: BotMirrorState | null
  chatPath: string | null
}): string {
  const { state } = input
  const lines = [
    input.asked
      ? `Your owner moved you from ${input.from} to ${input.here}. You run here now; ${input.from} has stopped.`
      : `${input.from} went quiet, so ${input.here} took over your turn. You run here now; ${input.from} stopped and will not repeat your work.`,
    ''
  ]
  if (input.chatPath) {
    lines.push(
      `Your conversation so far is in ${input.chatPath}. Read it before you do anything else.`
    )
  }
  if (state?.lastAsk) {
    lines.push('', 'The last thing your owner asked:', '', state.lastAsk)
  }
  if (state?.working) {
    lines.push(
      '',
      `You were in the middle of a step on ${input.from}. Before repeating anything that leaves this computer (a push, a publish, a message), check whether it already happened; if you can't tell, ask your owner.`
    )
  }
  for (const work of state?.work ?? []) {
    lines.push(
      '',
      `Workspace ${work.name} (${work.repo}, branch ${work.branch}): its code, uncommitted changes included${work.uncommitted.length ? ` (${work.uncommitted.length} files)` : ''}, is at ${work.receivedRef} in that project here. Start a workspace from it with \`topo worktree create --repo <that project> --base-branch ${work.receivedRef}\`.`
    )
  }
  const open = state?.items ?? []
  if (open.length > 0) {
    lines.push('', `Your open items on ${input.from}:`)
    for (const item of open.slice(0, 50)) {
      lines.push(`- #${item.number} ${item.title} (${item.status})`)
    }
  }
  lines.push(
    '',
    'Tools this computer lacks: do the rest and leave that step waiting, saying which host can do it.'
  )
  return lines.join('\n')
}

/** Where a returning host keeps its unsynced work: a branch named after it, never over the other's. */
export function unsyncedBranchName(hostLabel: string, branch: string, now: Date): string {
  const host =
    hostLabel
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'host'
  const day = now.toISOString().slice(0, 10)
  const name = branch.replace(/[^A-Za-z0-9/_.-]+/g, '-').replace(/^[-/.]+/, '') || 'work'
  return `${host}/sin-sincronizar/${day}/${name}`
}
