import {
  BOT_MIRROR_METHODS,
  type BotMirrorComputer,
  type BotMirrorStatus,
  type BotMirrorView
} from '../../shared/bot-mirror/bot-mirror-contract'
import type { CommandHandler, HandlerContext } from '../dispatch/dispatch'
import { getOptionalStringFlag, getRequiredStringFlag } from '../arguments/flags'
import { printResult } from '../output/command-result-output'
import { RuntimeClientError } from '../runtime/connection/types'
import { findBot } from './bot'

type Client = HandlerContext['client']
type Computers = { machineId: string | null; computers: BotMirrorComputer[] }

async function computerId(client: Client, name: string): Promise<string> {
  const { result } = await client.call<Computers>(BOT_MIRROR_METHODS.computers)
  const key = name.trim().toLowerCase()
  const found =
    result.computers.find((entry) => entry.machineId === name.trim()) ??
    result.computers.find((entry) => entry.label.toLowerCase() === key)
  if (!found) {
    const known = result.computers.map((entry) => entry.label).join(', ') || 'none'
    throw new RuntimeClientError('invalid_argument', `No computer named ${name}. Known: ${known}`)
  }
  return found.machineId
}

function takeoverMs(flags: Map<string, string | boolean>): number | undefined {
  const raw = getOptionalStringFlag(flags, 'takeover')
  if (raw === undefined) {
    return undefined
  }
  const minutes = Number(raw)
  if (!Number.isInteger(minutes) || minutes < 1 || minutes > 1440) {
    throw new RuntimeClientError('invalid_argument', '--takeover is whole minutes, 1 to 1440')
  }
  return minutes * 60_000
}

export function formatBotHosts(name: string, view: BotMirrorView | null): string {
  if (!view) {
    return `${name} lives on this computer only.`
  }
  const lines = view.hosts.map((host) => {
    const role = host.holder ? 'has the turn' : host.ready ? 'backup, ready' : 'backup, not ready'
    return `  ${host.label}${host.self ? ' (this computer)' : ''}: ${role}`
  })
  const wait = `Takes over after ${Math.round(view.takeoverAfterMs / 60_000)} min.`
  const cloud = view.cloudOff ? ' Takeover is off until this computer signs in to Topo Cloud.' : ''
  return [`${name} lives on:`, ...lines, `${wait}${cloud}`].join('\n')
}

export const BOT_HOSTS_HANDLERS: Record<string, CommandHandler> = {
  'bot hosts': async ({ flags, client, json }) => {
    const bot = await findBot(client, getRequiredStringFlag(flags, 'bot'))
    const response = await client.call<BotMirrorStatus>(BOT_MIRROR_METHODS.status)
    const view = response.result.bots.find((entry) => entry.botId === bot.id) ?? null
    printResult({ ...response, result: { view } }, json, (value) =>
      formatBotHosts(bot.name, value.view)
    )
  },
  'bot hosts set': async ({ flags, client, json }) => {
    const bot = await findBot(client, getRequiredStringFlag(flags, 'bot'))
    const names = getRequiredStringFlag(flags, 'on')
      .split(',')
      .map((entry) => entry.trim())
      .filter(Boolean)
    const hosts: string[] = []
    for (const name of names) {
      hosts.push(await computerId(client, name))
    }
    const wait = takeoverMs(flags)
    const response = await client.call<BotMirrorView>(BOT_MIRROR_METHODS.share, {
      botId: bot.id,
      hosts,
      ...(wait ? { takeoverAfterMs: wait } : {})
    })
    printResult(response, json, (view) => formatBotHosts(bot.name, view))
  },
  'bot hosts off': async ({ flags, client, json }) => {
    const bot = await findBot(client, getRequiredStringFlag(flags, 'bot'))
    const response = await client.call<{ unshared: boolean }>(BOT_MIRROR_METHODS.unshare, {
      botId: bot.id
    })
    printResult(response, json, () => `${bot.name} lives on this computer only now.`)
  },
  'bot move': async ({ flags, client, json }) => {
    const bot = await findBot(client, getRequiredStringFlag(flags, 'bot'))
    const to = getRequiredStringFlag(flags, 'to')
    const response = await client.call<{ asked: boolean }>(BOT_MIRROR_METHODS.handOver, {
      botId: bot.id,
      to: await computerId(client, to)
    })
    printResult(response, json, () => `Asked to move ${bot.name} to ${to}.`)
  }
}
