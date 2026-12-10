// The bots that hosts' hellos turned on in a Linear workspace, and an account's own bot by id.
import type { ConnectorBot, ConnectorBotWorkspace } from '@topo-cloud/connector-contract'
import { hostsWithBot, readHostBots, readHostHello } from '../connector/connector-hosts'
import { getDatabase } from '../database/topo-cloud-database'
import { HttpError } from '../http/json-endpoint'

export type LinearHostedBot = {
  userId: string
  machineId: string
  bot: ConnectorBot
  /** The bot's row for this workspace: the Linear people its owner lets ask it. */
  workspace: ConnectorBotWorkspace
}

export function linearRowOf(bot: ConnectorBot, workspaceId: string): ConnectorBotWorkspace | null {
  return (
    bot.sharedAppWorkspaces?.find(
      (row) => row.source === 'linear' && row.workspaceId === workspaceId
    ) ?? null
  )
}

/** Every bot a host's current hello turned on in the workspace, newest hello first. */
export async function linearBotsInWorkspace(workspaceId: string): Promise<LinearHostedBot[]> {
  const db = await getDatabase()
  // A cheap prefilter; the bot's own rows decide.
  const rows = await db.execute({
    sql: `SELECT b.user_id, b.machine_id, b.bot_json FROM connector_host_bots b
          JOIN connector_hosts h ON h.user_id = b.user_id AND h.machine_id = b.machine_id
          WHERE b.bot_json LIKE ? ORDER BY h.hello_at DESC`,
    args: [`%${workspaceId.replace(/[%_]/g, '')}%`]
  })
  return rows.rows.flatMap((row) => {
    const bot = JSON.parse(String(row.bot_json)) as ConnectorBot
    const workspace = linearRowOf(bot, workspaceId)
    return workspace
      ? [{ userId: String(row.user_id), machineId: String(row.machine_id), bot, workspace }]
      : []
  })
}

/** The account's bot by id, on the host whose hello listed it last; 404 unknown_bot otherwise. */
export async function requireAccountBot(
  userId: string,
  botId: string
): Promise<{ machineId: string; bot: ConnectorBot }> {
  let found: { machineId: string; bot: ConnectorBot; helloAt: number } | null = null
  for (const machineId of await hostsWithBot(userId, botId)) {
    const [hello, bots] = await Promise.all([
      readHostHello(userId, machineId),
      readHostBots(userId, machineId)
    ])
    const bot = bots.find((entry) => entry.id === botId)
    if (bot && hello && (!found || hello.helloAt > found.helloAt)) {
      found = { machineId, bot, helloAt: hello.helloAt }
    }
  }
  if (!found) {
    throw new HttpError(404, 'unknown_bot')
  }
  return { machineId: found.machineId, bot: found.bot }
}
