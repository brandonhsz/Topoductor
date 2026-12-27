// What every agent Topo launches learns about the owner's second brain: its index for the workspace
// and how to read, search and propose. Bot chats get none: they may act for teammates.
import type { Bot } from '../../shared/bot-types'
import type { BrainIndex } from '../../shared/brain/brain-types'
import { botOfHomeWorkspace } from '../../shared/bots/workspaces/bot-homes'
import { withTimeout } from '../../shared/concurrency/promise-timeout-fallback'
import type { Repo } from '../../shared/repository/repo-types'
import { brainCallerScopes } from './brain-caller-scope'
import type { BrainRemote } from './brain-ops'

export const BRAIN_LAUNCH_INDEX_LINE_CAP = 80
// A launch never waits long on the brain: a slow worker just means this agent starts without it.
const INDEX_READ_BUDGET_MS = 1_500

export type BrainLaunchStore = {
  getRepo?: (repoId: string) => Pick<Repo, 'gitRemoteIdentity'> | undefined
  getBots?: () => readonly Pick<Bot, 'folderWorkspaceId'>[]
}

let access: (() => BrainRemote) | null = null

/** The runtime hands over its brain; launches run outside it and reach the brain here. */
export function setBrainLaunchAccess(next: (() => BrainRemote) | null): void {
  access = next
}

export function brainInstructionsText(index: BrainIndex): string {
  return [
    '## The owner’s second brain (Topo)',
    'The owner keeps one memory shared by all their agents. What it holds for this workspace:',
    '',
    index.markdown || '(empty so far)',
    ...(index.truncated ? [`(${index.pages} pages in all; search for the rest)`] : []),
    '',
    '- Before asking the owner something they may have told an agent before, search it: `topo brain search --query <text>`. Read a page: `topo brain read --page <slug>`.',
    '- When you learn something durable (a decision and why, a gotcha, a preference, how something is done here), propose it: `topo brain propose --title <text> --body <text> --reason <why>`. One fact per page; `--page <id>` rewrites an existing one; `--scope global` for facts that hold in every repo.',
    '- The owner approves proposals. Never run `topo brain approve`, `reject` or `forget` unless the owner explicitly asks in this conversation. Never propose secrets or personal data.'
  ].join('\n')
}

export async function brainLaunchInstructions(
  workspaceId: string | null | undefined,
  store: BrainLaunchStore
): Promise<string | null> {
  const brain = access
  if (!brain || botOfHomeWorkspace(store.getBots?.() ?? [], workspaceId)) {
    return null
  }
  const { scopes } = brainCallerScopes(workspaceId ?? null, (repoId) => store.getRepo?.(repoId))
  const index = await withTimeout(
    brain().index(scopes, BRAIN_LAUNCH_INDEX_LINE_CAP),
    INDEX_READ_BUDGET_MS,
    null
  )
  return index ? brainInstructionsText(index) : null
}
