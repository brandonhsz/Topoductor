// `topo bot create --offer`: shows the owner a card proposing a new bot, which creates nothing until
// they press Create bot. Creating a bot is the owner's, in Topo.
import { readInjectedAgentSessionId } from '#shared/agent-session/lifecycle/launch/agent-session-caller-env'
import { BOT_AGENTS, isBotAgent, type BotAgent } from '#shared/bot-types'
import type { RpcResultByMethod } from '#shared/rpc-contract/rpc-result-by-method'
import {
  BOTS_CLI_CREATE_RUNTIME_CAPABILITY,
  BOTS_CREATE_OFFER_AGENT_RUNTIME_CAPABILITY,
  BOTS_CREATE_OFFER_DESTINATION_RUNTIME_CAPABILITY,
  BOTS_CREATE_OFFER_LAUNCH_RUNTIME_CAPABILITY
} from '#shared/bot-runtime-capabilities'
import { applyBotAgentSetupEdit } from './bot-agent-setup-edit'
import { BOT_TEMPLATES, botTemplate } from '#shared/bots/create/bot-templates'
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
import type { RpcSendParams } from '#shared/rpc-contract/rpc-send-params'
import { formatBot } from './bot'
import { callBots } from './bot-client'
import { handedWorkspacesOf } from './bot-create-workspaces'
import { BOTS_TEMPLATES_RUNTIME_CAPABILITY } from '../../shared/bot-runtime-capabilities'
import type { BotTemplate } from '../../shared/bots/create/bot-templates'
import { proposalCreateParams } from '../../shared/bots/create/bot-proposal'
import { readInjectedBotToken } from '../../shared/agent-session/lifecycle/launch/agent-session-caller-env'

const BOT_CANT_CREATE =
  'A bot can’t create a bot. Propose one with --offer; your owner creates it from the card.'

function parseHostStatusCapabilities(raw: unknown): readonly string[] | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return null
  }
  if (!('capabilities' in raw) || raw.capabilities === undefined) {
    return []
  }
  if (!Array.isArray(raw.capabilities)) {
    return null
  }
  const result: string[] = []
  for (let i = 0; i < raw.capabilities.length; i += 1) {
    const entry: unknown = raw.capabilities[i]
    if (typeof entry !== 'string') {
      return null
    }
    result.push(entry)
  }
  return result
}

function agentFlag(value: string | undefined): BotAgent | undefined {
  if (value !== undefined && !isBotAgent(value)) {
    throw new RuntimeClientError('invalid_argument', `--agent is one of: ${BOT_AGENTS.join(', ')}`)
  }
  return value
}

function createOffer(client: RuntimeClient, params: RpcSendParams<'bots.createOffer'>) {
  if (params.agent === undefined && params.launch === undefined && params.on === undefined) {
    return callBots(client, 'bots.createOffer', params)
  }
  return client.call('bots.createOffer', params, {
    requestSelection: {
      paramsForStatus: (raw) => {
        const capabilities = parseHostStatusCapabilities(raw)
        if (capabilities === null) {
          throw new RuntimeClientError(
            'invalid_runtime_response',
            'The Topo host returned an invalid status response.'
          )
        }
        if (
          params.on !== undefined &&
          !capabilities.includes(BOTS_CREATE_OFFER_DESTINATION_RUNTIME_CAPABILITY)
        ) {
          throw new RuntimeClientError(
            'incompatible_runtime',
            'The Topo running this chat can’t put a server on a bot offer yet. Update Topo there before using --on.'
          )
        }
        if (
          params.launch !== undefined &&
          !capabilities.includes(BOTS_CREATE_OFFER_LAUNCH_RUNTIME_CAPABILITY)
        ) {
          throw new RuntimeClientError(
            'incompatible_runtime',
            'This Topo can’t put a model or effort on a card yet. Update Topo, or leave out --model and --effort.'
          )
        }
        if (
          params.agent !== undefined &&
          !capabilities.includes(BOTS_CREATE_OFFER_AGENT_RUNTIME_CAPABILITY)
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
  const worktrees = await handedWorkspacesOf(client, worktreeSelectors)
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
  const result = await client.call<RpcResultByMethod['bots.create']>('bots.create', undefined, {
    requestSelection: {
      paramsForStatus: (raw) => {
        const capabilities = parseHostStatusCapabilities(raw)
        if (capabilities === null) {
          throw new RuntimeClientError(
            'invalid_runtime_response',
            'The Topo host returned an invalid status response.'
          )
        }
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
