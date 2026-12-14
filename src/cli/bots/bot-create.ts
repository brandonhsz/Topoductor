// `topo bot create`: makes a bot on the Topo the command reaches (--environment picks a server).
// `--offer`, from a bot's chat, only shows the owner a card proposing one: a bot never creates a bot.
import * as z from 'zod'
import {
  readInjectedAgentSessionId,
  readInjectedBotToken
} from '../../shared/agent-session/lifecycle/launch/agent-session-caller-env'
import { BOT_AGENTS, isBotAgent, type Bot, type BotAgent } from '../../shared/bot-types'
import {
  BOTS_CLI_CREATE_RUNTIME_CAPABILITY,
  BOTS_CREATE_OFFER_AGENT_RUNTIME_CAPABILITY,
  BOTS_CREATE_OFFER_DESTINATION_RUNTIME_CAPABILITY,
  BOTS_CREATE_OFFER_LAUNCH_RUNTIME_CAPABILITY,
  BOTS_TEMPLATES_RUNTIME_CAPABILITY
} from '../../shared/bot-runtime-capabilities'
import type { BotLaunch } from '../../shared/bots/bot-launch'
import { applyBotAgentSetupEdit } from './bot-agent-setup-edit'
import { BOT_TEMPLATES, botTemplate, type BotTemplate } from '../../shared/bots/bot-templates'
import { proposalCreateParams } from '../../shared/bots/bot-proposal'
import type { HandedWorkspace } from '../../shared/bots/bot-made-for-workspaces'
import type {
  RuntimeWorktreePsSummary,
  RuntimeWorktreeRecord
} from '../../shared/worktree/catalog/runtime-worktree-contracts'
import type { CommandHandler } from '../dispatch/dispatch'
import {
  getOptionalStringFlag,
  getPresentStringFlag,
  getRepeatedStringFlag,
  getRequiredStringFlag
} from '../arguments/flags'
import { printResult } from '../output/command-result-output'
import { RuntimeClientError } from '../runtime/connection/types'
import type { RuntimeClient } from '../runtime/client'
import { callBots, formatBot } from './bot'
import { WORKTREE_PS_SINCE_READ_LIMIT } from '../workspaces/worktree-ps-recent'
import { readWorktreePsAcrossServers } from '../workspaces/worktree-ps-fleet'

/** The listed row a selector names, when exactly one does. */
function rowFor(
  rows: RuntimeWorktreePsSummary[],
  selector: string
): RuntimeWorktreePsSummary | undefined {
  const value = selector.replace(/^(id|name):/, '')
  const matches = rows.filter((row) =>
    selector.startsWith('id:')
      ? row.worktreeId === value
      : selector.startsWith('name:')
        ? row.displayName === value
        : row.worktreeId === value || row.displayName === value
  )
  return matches.length === 1 ? matches[0] : undefined
}

async function worktreesOf(client: RuntimeClient, selectors: string[]): Promise<HandedWorkspace[]> {
  if (selectors.length === 0) {
    return []
  }
  // Listed rows cover paired servers too; anything else is resolved here.
  const rows = (
    await readWorktreePsAcrossServers(
      client,
      { limit: WORKTREE_PS_SINCE_READ_LIMIT },
      undefined,
      false
    )
  ).result.worktrees
  const found: HandedWorkspace[] = []
  for (const selector of selectors) {
    const row = rowFor(rows, selector)
    const record = row
      ? { id: row.worktreeId, displayName: row.displayName }
      : (
          await client.call<{ worktree: RuntimeWorktreeRecord }>('worktree.show', {
            worktree: selector
          })
        ).result.worktree
    if (!found.some((entry) => entry.id === String(record.id))) {
      found.push({ id: String(record.id), name: String(record.displayName || selector) })
    }
  }
  return found
}

const BOT_CANT_CREATE =
  'A bot can’t create a bot. Propose one with --offer; your owner creates it from the card.'

const OfferHostStatus = z.object({ capabilities: z.array(z.string()).optional() })

function agentFlag(value: string | undefined): BotAgent | undefined {
  if (value !== undefined && !isBotAgent(value)) {
    throw new RuntimeClientError('invalid_argument', `--agent is one of: ${BOT_AGENTS.join(', ')}`)
  }
  return value
}

function createOffer(
  client: RuntimeClient,
  params: Record<string, unknown> & { agent?: BotAgent; launch?: BotLaunch; on?: string }
) {
  if (params.agent === undefined && params.launch === undefined && params.on === undefined) {
    return callBots<{ offered: boolean; message: string }>(client, 'bots.createOffer', params)
  }
  return client.call<{ offered: boolean; message: string }>('bots.createOffer', params, {
    requestSelection: {
      paramsForStatus: (raw) => {
        const status = OfferHostStatus.safeParse(raw)
        if (!status.success) {
          throw new RuntimeClientError(
            'invalid_runtime_response',
            'The Topo host returned an invalid status response.'
          )
        }
        if (
          params.on !== undefined &&
          !status.data.capabilities?.includes(BOTS_CREATE_OFFER_DESTINATION_RUNTIME_CAPABILITY)
        ) {
          throw new RuntimeClientError(
            'incompatible_runtime',
            'The Topo running this chat can’t put a server on a bot offer yet. Update Topo there before using --on.'
          )
        }
        if (
          params.launch !== undefined &&
          !status.data.capabilities?.includes(BOTS_CREATE_OFFER_LAUNCH_RUNTIME_CAPABILITY)
        ) {
          throw new RuntimeClientError(
            'incompatible_runtime',
            'This Topo can’t put a model or effort on a card yet. Update Topo, or leave out --model and --effort.'
          )
        }
        if (
          params.agent !== undefined &&
          !status.data.capabilities?.includes(BOTS_CREATE_OFFER_AGENT_RUNTIME_CAPABILITY)
        ) {
          throw new RuntimeClientError(
            'incompatible_runtime',
            'This Topo can’t put an agent on a card yet. Update Topo, or leave out --agent.'
          )
        }
        return params
      }
    }
  })
}

/** What the bot is for, from --purpose, --watches, --does, --reports and --template's defaults. */
function seedFlags(flags: Parameters<CommandHandler>[0]['flags'], command: string) {
  const templateId = getOptionalStringFlag(flags, 'template')
  const template: BotTemplate | null = templateId === undefined ? null : botTemplate(templateId)
  if (templateId !== undefined && !template) {
    throw new RuntimeClientError(
      'invalid_argument',
      `--template is one of: ${BOT_TEMPLATES.map((entry) => entry.id).join(', ')}`
    )
  }
  const purpose = getOptionalStringFlag(flags, 'purpose') ?? template?.line
  if (!purpose) {
    throw new RuntimeClientError(
      'invalid_argument',
      `${command} needs --purpose: what the bot is for, in one sentence.`
    )
  }
  const field = (name: 'watches' | 'does' | 'reports') =>
    getOptionalStringFlag(flags, name) ?? template?.[name]
  return {
    template,
    name:
      getOptionalStringFlag(flags, 'name') ??
      template?.name ??
      getRequiredStringFlag(flags, 'name'),
    purpose,
    watches: field('watches'),
    does: field('does'),
    reports: field('reports')
  }
}

async function offer({ flags, client, json }: Parameters<CommandHandler>[0]): Promise<void> {
  const callerSessionId = readInjectedAgentSessionId()
  if (!callerSessionId) {
    throw new RuntimeClientError('invalid_argument', "Run this from a bot's chat.")
  }
  const agent = agentFlag(getOptionalStringFlag(flags, 'agent'))
  const model = getPresentStringFlag(flags, 'model')
  const effort = getPresentStringFlag(flags, 'effort')
  if (model?.trim() === '' || effort?.trim() === '') {
    throw new RuntimeClientError('invalid_argument', 'Invalid launch choice')
  }
  const launch =
    model !== undefined || effort !== undefined
      ? applyBotAgentSetupEdit({ agent }, { kind: 'set', model, effort })?.launch
      : undefined
  const on = flags.has('on') ? getRequiredStringFlag(flags, 'on') : undefined
  const { template, name, purpose, watches, does, reports } = seedFlags(flags, '--offer')
  const worktreeSelectors = getRepeatedStringFlag(flags, 'worktree')
  if (on !== undefined && worktreeSelectors.length > 0) {
    throw new RuntimeClientError('invalid_argument', '--on cannot be combined with --worktree.')
  }
  const worktrees = await worktreesOf(client, worktreeSelectors)
  const result = await createOffer(client, {
    callerSessionId,
    name,
    purpose,
    ...(watches ? { watches } : {}),
    ...(does ? { does } : {}),
    ...(reports ? { reports } : {}),
    ...(template ? { templateId: template.id } : {}),
    ...(worktrees.length ? { worktrees } : {}),
    ...(agent ? { agent } : {}),
    ...(launch ? { launch } : {}),
    ...(on !== undefined ? { on } : {})
  })
  printResult(result, json, (value) => value.message)
}

const CreateHostStatus = z.object({ capabilities: z.array(z.string()).optional() })

/** The bot itself, on the Topo this command reaches; never from a bot's chat or run. */
async function create({ flags, client, json }: Parameters<CommandHandler>[0]): Promise<void> {
  const botToken = readInjectedBotToken()
  if (botToken) {
    throw new RuntimeClientError('invalid_argument', BOT_CANT_CREATE)
  }
  if (flags.has('on') || flags.has('worktree') || flags.has('model') || flags.has('effort')) {
    throw new RuntimeClientError(
      'invalid_argument',
      '--on, --worktree, --model and --effort go with --offer. Pick the server with --environment.'
    )
  }
  const agent = agentFlag(getOptionalStringFlag(flags, 'agent'))
  const projectId = getOptionalStringFlag(flags, 'project')
  const seed = seedFlags(flags, 'topo bot create')
  const callerSessionId = readInjectedAgentSessionId()
  const result = await client.call<{ bot: Bot }>('bots.create', undefined, {
    requestSelection: {
      paramsForStatus: (raw) => {
        const status = CreateHostStatus.safeParse(raw)
        if (!status.success) {
          throw new RuntimeClientError(
            'invalid_runtime_response',
            'The Topo host returned an invalid status response.'
          )
        }
        const capabilities = status.data.capabilities ?? []
        if (!capabilities.includes(BOTS_CLI_CREATE_RUNTIME_CAPABILITY)) {
          throw new RuntimeClientError(
            'incompatible_runtime',
            'This Topo can’t create bots from the CLI yet. Update Topo there, or create it in Topo.'
          )
        }
        const { agent: _defaultAgent, ...params } = proposalCreateParams(
          {
            name: seed.name,
            purpose: seed.purpose,
            ...(seed.watches ? { watches: seed.watches } : {}),
            ...(seed.does ? { does: seed.does } : {}),
            ...(seed.reports ? { reports: seed.reports } : {}),
            ...(seed.template ? { templateId: seed.template.id, mascot: seed.template.mascot } : {})
          },
          agent ?? 'claude',
          { templatePackages: capabilities.includes(BOTS_TEMPLATES_RUNTIME_CAPABILITY) }
        )
        // No --agent: the host's own default, as New bot in Topo.
        return {
          ...params,
          ...(agent ? { agent } : {}),
          ...(projectId ? { projectId } : {}),
          ...(callerSessionId ? { callerSessionId } : {})
        }
      }
    }
  })
  printResult(result, json, ({ bot }) => `Created ${formatBot(bot)}`)
}

export const BOT_CREATE_HANDLERS: Record<string, CommandHandler> = {
  'bot create': async (context) => {
    await (context.flags.has('offer') ? offer(context) : create(context))
  }
}
