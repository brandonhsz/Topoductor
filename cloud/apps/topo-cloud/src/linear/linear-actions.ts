// The shared verbs a bot takes in Linear (action-messages.ts): what it can do there, its workspaces
// and teams, reading an issue, commenting on one, and finding issues, teams and projects.
import {
  formatConnectorRef,
  parseConnectorRef,
  workspaceRef,
  type ConnectorActionRequest,
  type ConnectorActionResponse,
  type ConnectorActionResult,
  type ConnectorBot
} from '@topo-cloud/connector-contract'
import type { ConnectorCaller } from '../connector/connector-tokens'
import { HttpError } from '../http/json-endpoint'
import { LinearAuthError } from './linear-api'
import { refuseLinearAction as refuse } from './linear-action-refusal'
import { requireAccountBot } from './linear-bots'
import type { LinearConfig } from './linear-config'
import { find, places } from './linear-find'
import {
  ISSUE_KEY,
  ISSUE_LINK,
  botWorkspaces,
  findIssue,
  issueView,
  readResult,
  type BotWorkspace
} from './linear-issue-lookup'
import { postLinearComment } from './linear-posts'

/** A Linear ref, issue key or issue link: what this source acts on. */
export function isLinearRef(ref: string): boolean {
  const trimmed = ref.trim()
  return (
    parseConnectorRef(trimmed)?.source === 'linear' ||
    ISSUE_KEY.test(trimmed) ||
    ISSUE_LINK.test(trimmed)
  )
}

const YES = { status: 'yes' as const, actor: 'bot' as const }

function capabilities(workspaces: BotWorkspace[]): ConnectorActionResult {
  const off = {
    status: 'no' as const,
    actor: 'bot' as const,
    reason: 'Turn the bot on in a Linear workspace where Topo is installed.'
  }
  const verb = workspaces.length > 0 ? YES : off
  return {
    sources: [
      {
        source: 'linear',
        ...(workspaces[0]
          ? {
              workspace: {
                ref: formatConnectorRef(workspaceRef('linear', workspaces[0].workspaceId)),
                label: workspaces[0].name
              }
            }
          : {}),
        verbs: { reply: verb, read: verb, post: verb, find: verb }
      }
    ]
  }
}

/** POST /v1/connector/actions for a Linear ref, or Linear's capabilities and places. */
export async function linearAct(
  config: LinearConfig,
  caller: ConnectorCaller,
  body: ConnectorActionRequest
): Promise<ConnectorActionResponse> {
  const { bot } = await requireAccountBot(caller.userId, body.botId)
  try {
    return await actOn(config, caller, bot, body)
  } catch (error) {
    if (error instanceof LinearAuthError) {
      return refuse(
        'not_installed',
        'Linear refused Topo’s install in this workspace; reinstall Topo there.'
      )
    }
    throw error
  }
}

async function actOn(
  config: LinearConfig,
  caller: ConnectorCaller,
  bot: ConnectorBot,
  body: ConnectorActionRequest
): Promise<ConnectorActionResponse> {
  const workspaces = await botWorkspaces(config, bot)
  switch (body.verb) {
    case 'capabilities':
      return { ok: true, result: capabilities(workspaces) }
    case 'places':
      return { ok: true, result: await places(workspaces) }
    case 'find':
      return find(workspaces, body)
    case 'read':
    case 'post': {
      if (!body.ref) {
        return refuse('invalid_args', 'Name the issue: its key (ENG-123), its link, or its ref.')
      }
      if (body.verb === 'post' && (body.args.title || !body.args.text)) {
        return body.args.title
          ? refuse('unsupported', 'Topo Cloud doesn’t create Linear issues yet.')
          : refuse('invalid_args', 'Say what to post.')
      }
      const found = await findIssue(
        workspaces,
        body.ref,
        body.verb === 'read' ? (body.args.limit ?? 50) : 0
      )
      if (!found) {
        return refuse(
          'not_found',
          `No issue "${body.ref}" in the Linear workspaces ${bot.name} is turned on in.`
        )
      }
      if (body.verb === 'read') {
        return { ok: true, result: readResult(found.workspace.workspaceId, found.issue) }
      }
      const posted = await postLinearComment(config, {
        userId: caller.userId,
        postKey: `post:${bot.id}:${body.args.postId ?? `${found.issue.id}:${body.args.text}`}`,
        workspaceId: found.workspace.workspaceId,
        issueId: found.issue.id,
        body: body.args.text!,
        botName: bot.name
      })
      return {
        ok: true,
        result: {
          target: issueView(found.workspace.workspaceId, found.issue),
          ...(posted.url && URL.canParse(posted.url) ? { url: posted.url } : {})
        }
      }
    }
    default:
      return refuse('unsupported', `Linear doesn’t take ${body.verb} from Topo Cloud yet.`)
  }
}

/** POST /v1/connector/bots/:id/linear/comments: the bot comments on an issue by its key. */
export async function postBotLinearComment(
  config: LinearConfig,
  caller: ConnectorCaller,
  botId: string,
  input: { postId: string; issue: string; text: string }
): Promise<void> {
  const { bot } = await requireAccountBot(caller.userId, botId)
  const found = await findIssue(await botWorkspaces(config, bot), input.issue).catch(
    (error: unknown) => {
      throw error instanceof LinearAuthError ? new HttpError(409, 'not_installed') : error
    }
  )
  if (!found) {
    throw new HttpError(404, 'issue_not_found')
  }
  await postLinearComment(config, {
    userId: caller.userId,
    postKey: `post:${bot.id}:${input.postId}`,
    workspaceId: found.workspace.workspaceId,
    issueId: found.issue.id,
    body: input.text,
    botName: bot.name
  })
}
