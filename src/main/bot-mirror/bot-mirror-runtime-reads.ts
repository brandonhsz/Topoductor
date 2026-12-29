// What the holder reads of a bot on this host for its copy: its Home chat, open items, running turns
// and the workspaces it works in.
import type { Bot } from '../../shared/bot-types'
import { isFolderRepo } from '../../shared/repository/repo-kind'
import { getRepoRoutingConnectionId } from '../../shared/execution-host/execution-host'
import {
  folderWorkspaceKey,
  worktreeWorkspaceKey
} from '../../shared/workspace/identity/workspace-scope'
import type { BotMirrorItem } from '../../shared/bot-mirror/bot-mirror-contract'
import { projectStructuredAgentSessionMessages } from '../../shared/agent-session/view/structured-agent-session-message-projection'
import { formatWorkerTranscriptMessage } from '../../shared/native-chat/transcript/worker-transcript-text'
import { projectSavedChatContextItems } from '../native-chat/conversation-context/agent-session-saved-prompt-text'
import { getStructuredAgentSessionHost } from '../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { readAgentSessionRecordStore } from '../runtime/orchestration/addressing/session-lineage/structured-session-lineage'
import { botHomeLookup } from '../runtime/workspaces/process-listing/runtime-worktree-bot-home-lookup'
import { botOfHomeWorkspace } from '../../shared/bots/workspaces/bot-homes'
import type { TopoRuntimeService } from '../runtime/topo-runtime'
import { botTurns } from '../bots/runs/bot-automation-sessions'
import { receivedRef } from '../code-handoff/received-code'
import { snapshotWorktree } from '../../shared/code-handoff/worktree-snapshot'
import type { BotMirrorActivity } from './bot-mirror-copy'
import type { BotMirrorCode } from './bot-mirror-sender'

export type BotMirrorWorkCode = BotMirrorCode & {
  name: string
  repo: string
  branch: string
  ref: string
}

const OPEN_ITEM_STATUSES = ['needs_you', 'working', 'waiting', 'planned'] as const

/** The bot's own chats on this host. */
export function botSessionIds(runtime: TopoRuntimeService, bot: Bot): string[] {
  const store = readAgentSessionRecordStore()
  if (!store) {
    return []
  }
  const bots = runtime.parts.bots.records.list()
  return store
    .listRecords()
    .filter((record) => botOfHomeWorkspace(bots, record.location.workspaceId)?.id === bot.id)
    .map((record) => record.sessionId)
}

export const botWorking = (runtime: TopoRuntimeService, bot: Bot): boolean =>
  botSessionIds(runtime, bot).some((sessionId) => botTurns.running(sessionId))

export async function stopBotTurns(runtime: TopoRuntimeService, bot: Bot): Promise<void> {
  await Promise.all(
    botSessionIds(runtime, bot)
      .filter((sessionId) => botTurns.running(sessionId))
      .map((sessionId) => botTurns.stop(sessionId).catch(() => undefined))
  )
}

/** The Home chat as text, and the owner's newest message in it. */
export async function readHomeChat(
  bot: Bot
): Promise<{ chat: string | null; lastAsk: string | null }> {
  const host = getStructuredAgentSessionHost()
  if (!host || !bot.chatSessionId || !host.deps.store.getConversation(bot.chatSessionId)) {
    return { chat: null, lastAsk: null }
  }
  const context = await (await host.journalReads(bot.chatSessionId)).continuationContext()
  const messages = projectStructuredAgentSessionMessages(
    context.items,
    [],
    context.submissions,
    projectSavedChatContextItems
  )
  const texts = messages.flatMap((message) => formatWorkerTranscriptMessage(message) ?? [])
  const asks = messages.filter((message) => message.role === 'user')
  const last = asks.at(-1)
  return {
    chat: texts.length > 0 ? texts.join('\n\n') : null,
    lastAsk: last ? (formatWorkerTranscriptMessage(last) ?? null) : null
  }
}

export async function readOpenItems(
  runtime: TopoRuntimeService,
  bot: Bot
): Promise<BotMirrorItem[]> {
  const store = await runtime.parts.bots.botItems.existingStore(false)
  if (!store) {
    return []
  }
  const { items } = await store.list({
    botId: bot.id,
    statuses: OPEN_ITEM_STATUSES,
    limit: 200,
    skipCounts: true
  })
  return items.map((item) => ({
    number: item.number,
    title: item.title,
    status: item.status,
    note: null
  }))
}

/** Each local Git workspace the bot works in, as a snapshot with its uncommitted files. */
export async function readBotCode(
  runtime: TopoRuntimeService,
  bot: Bot,
  mirrorId: string
): Promise<BotMirrorWorkCode[]> {
  const { worktrees } = await runtime.parts.catalog.listManagedWorktrees(undefined, 500)
  const home = folderWorkspaceKey(bot.folderWorkspaceId)
  const homeOf = botHomeLookup(runtime.parts.host.requireStore(), worktrees)
  const repos = new Map(runtime.parts.catalog.listRepos().map((repo) => [repo.id, repo]))
  const found: BotMirrorWorkCode[] = []
  for (const worktree of worktrees) {
    const repo = repos.get(worktree.repoId)
    if (
      !repo ||
      isFolderRepo(repo) ||
      getRepoRoutingConnectionId(repo) ||
      homeOf(worktreeWorkspaceKey(worktree.id), worktree) !== home
    ) {
      continue
    }
    const snapshot = await snapshotWorktree(worktree.path).catch(() => null)
    if (!snapshot) {
      continue
    }
    const label = `topo-mirror-${mirrorId.slice(0, 8)}-${worktree.displayName || snapshot.branch}`
    found.push({
      label,
      repoId: repo.id,
      snapshot,
      name: worktree.displayName || snapshot.branch,
      repo: repo.displayName,
      branch: snapshot.branch,
      ref: receivedRef(label)
    })
  }
  return found
}

/** What the bot is doing now, for the copy its other hosts keep. */
export async function readBotActivity(
  runtime: TopoRuntimeService,
  bot: Bot,
  code: readonly BotMirrorWorkCode[]
): Promise<BotMirrorActivity> {
  const [{ chat, lastAsk }, items] = await Promise.all([
    readHomeChat(bot).catch(() => ({ chat: null, lastAsk: null })),
    readOpenItems(runtime, bot).catch(() => [])
  ])
  return {
    chat,
    lastAsk,
    working: botWorking(runtime, bot),
    items,
    work: code.map((work) => ({
      name: work.name,
      repo: work.repo,
      branch: work.branch,
      commit: work.snapshot.commit,
      uncommitted: work.snapshot.uncommitted.slice(0, 200),
      receivedRef: work.ref
    }))
  }
}
