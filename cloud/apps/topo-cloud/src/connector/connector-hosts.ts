import {
  CONNECTOR_LIMITS,
  ConnectorBotPageRequestSchema,
  ConnectorHelloRequestSchema,
  type ConnectorBot,
  type ConnectorHelloRequest,
  type ConnectorTrigger
} from '@topo-cloud/connector-contract'
import type { InStatement, Row } from '@libsql/client'
import { getDatabase } from '../database/topo-cloud-database'
import { HttpError, noContent, readJsonBody } from '../http/json-endpoint'
import { syncHooksWithHello } from '../webhooks/webhook-hello-sync'
import { connectorCloudFeatures } from './connector-cloud-features'
import { requireConnectorCaller, type ConnectorCaller } from './connector-tokens'
import { connectorWakeOffer } from './connector-wake'

/** What a host's current hello said, as the cloud keeps it. Later sources read this to route. */
export type HostHello = {
  userId: string
  machineId: string
  helloRev: number
  helloAt: number
  hostName: string
  platform: string
  runtime: string
  topoVersion: string
  ownerName: string | null
  contract: number
  features: string[]
  sources: string[]
  promptKinds: string[]
  hostKey: string | null
  /** Null when the hello sent no rules (a machine without the trigger feature). */
  triggers: ConnectorTrigger[] | null
  triggersTruncated: boolean | null
  unreadHookIds: string[]
  eventsSeq: number
  unsettledListed: boolean
}

type StoredHello = Pick<
  HostHello,
  | 'hostName'
  | 'platform'
  | 'runtime'
  | 'topoVersion'
  | 'ownerName'
  | 'contract'
  | 'features'
  | 'sources'
  | 'promptKinds'
  | 'hostKey'
>

function parseJson<T>(value: unknown, fallback: T): T {
  return typeof value === 'string' ? (JSON.parse(value) as T) : fallback
}

function toHostHello(row: Row): HostHello {
  const stored = parseJson<StoredHello>(row.hello_json, {} as StoredHello)
  return {
    ...stored,
    userId: String(row.user_id),
    machineId: String(row.machine_id),
    helloRev: Number(row.hello_rev),
    helloAt: Number(row.hello_at),
    triggers: parseJson<ConnectorTrigger[] | null>(row.triggers_json, null),
    triggersTruncated:
      row.triggers_truncated === null ? null : Number(row.triggers_truncated) === 1,
    unreadHookIds: parseJson<string[]>(row.unread_hook_ids_json, []),
    eventsSeq: Number(row.events_seq),
    unsettledListed: Number(row.unsettled_listed) === 1
  }
}

export async function readHostHello(userId: string, machineId: string): Promise<HostHello | null> {
  const db = await getDatabase()
  const row = (
    await db.execute({
      sql: 'SELECT * FROM connector_hosts WHERE user_id = ? AND machine_id = ?',
      args: [userId, machineId]
    })
  ).rows[0]
  return row ? toHostHello(row) : null
}

/** The caller's hello when `helloRev` is still current; otherwise the 409 that asks for a new one. */
export async function requireCurrentHello(
  caller: ConnectorCaller,
  helloRev: number
): Promise<HostHello> {
  const host = await readHostHello(caller.userId, caller.machineId)
  if (!host || host.helloRev !== helloRev) {
    throw new HttpError(409, 'hello_required')
  }
  return host
}

/** The bots a host's last hello listed. */
export async function readHostBots(userId: string, machineId: string): Promise<ConnectorBot[]> {
  const db = await getDatabase()
  const rows = (
    await db.execute({
      sql: 'SELECT bot_json FROM connector_host_bots WHERE user_id = ? AND machine_id = ? ORDER BY bot_id',
      args: [userId, machineId]
    })
  ).rows
  return rows.map((row) => JSON.parse(String(row.bot_json)) as ConnectorBot)
}

/** The account's hosts whose hello lists the bot (a bot lives on one host, but ids are the host's own). */
export async function hostsWithBot(userId: string, botId: string): Promise<string[]> {
  const db = await getDatabase()
  const rows = (
    await db.execute({
      sql: 'SELECT machine_id FROM connector_host_bots WHERE user_id = ? AND bot_id = ?',
      args: [userId, botId]
    })
  ).rows
  return rows.map((row) => String(row.machine_id))
}

async function takeStagedPages(
  caller: ConnectorCaller,
  botPages: { inventoryId: string; pages: number },
  now: number
): Promise<ConnectorBot[]> {
  const db = await getDatabase()
  const rows = (
    await db.execute({
      sql: `SELECT page_index, pages, bots_json FROM connector_bot_pages
            WHERE user_id = ? AND machine_id = ? AND inventory_id = ? AND created_at > ?
            ORDER BY page_index`,
      args: [
        caller.userId,
        caller.machineId,
        botPages.inventoryId,
        now - CONNECTOR_LIMITS.botPageTtlMs
      ]
    })
  ).rows
  await db.execute({
    sql: 'DELETE FROM connector_bot_pages WHERE user_id = ? AND machine_id = ? AND inventory_id = ?',
    args: [caller.userId, caller.machineId, botPages.inventoryId]
  })
  const complete =
    rows.length === botPages.pages &&
    rows.every(
      (row, index) => Number(row.page_index) === index && Number(row.pages) === botPages.pages
    )
  if (!complete) {
    throw new HttpError(409, 'bot_pages_missing')
  }
  return rows.flatMap((row) => JSON.parse(String(row.bots_json)) as ConnectorBot[])
}

/** PUT /v1/connector/bot-pages: stages one page until the hello naming its inventory. */
export async function stageBotPage(request: Request, now = Date.now()): Promise<Response> {
  const caller = await requireConnectorCaller(request)
  const page = await readJsonBody(
    request,
    ConnectorBotPageRequestSchema,
    CONNECTOR_LIMITS.maxRequestBytes
  )
  const db = await getDatabase()
  await db.batch(
    [
      {
        sql: 'DELETE FROM connector_bot_pages WHERE user_id = ? AND machine_id = ? AND created_at <= ?',
        args: [caller.userId, caller.machineId, now - CONNECTOR_LIMITS.botPageTtlMs]
      },
      {
        sql: `INSERT INTO connector_bot_pages (user_id, machine_id, inventory_id, page_index, pages, bots_json, created_at)
              VALUES (?, ?, ?, ?, ?, ?, ?)
              ON CONFLICT(user_id, machine_id, inventory_id, page_index) DO UPDATE SET
                pages = excluded.pages, bots_json = excluded.bots_json, created_at = excluded.created_at`,
        args: [
          caller.userId,
          caller.machineId,
          page.inventoryId,
          page.index,
          page.pages,
          JSON.stringify(page.bots),
          now
        ]
      }
    ],
    'write'
  )
  return noContent()
}

function storedHello(hello: ConnectorHelloRequest): StoredHello {
  return {
    hostName: hello.hostName,
    platform: hello.platform,
    runtime: hello.runtime,
    topoVersion: hello.topoVersion,
    ownerName: hello.ownerName ?? null,
    contract: hello.contract,
    features: hello.features,
    sources: hello.sources,
    promptKinds: hello.promptKinds,
    hostKey: hello.hostKey ?? null
  }
}

/**
 * PUT /v1/connector/hello: a new revision for this host, its bots (when listed) and rules, and the
 * webhooks its rules make live. Everything sent under an older revision is refused from now on.
 */
export async function sayHello(request: Request, now = Date.now()) {
  const caller = await requireConnectorCaller(request)
  const hello = await readJsonBody(
    request,
    ConnectorHelloRequestSchema,
    CONNECTOR_LIMITS.maxRequestBytes
  )
  const bots = hello.botPages ? await takeStagedPages(caller, hello.botPages, now) : hello.bots
  const { userId, machineId } = caller
  const statements: InStatement[] = [
    {
      sql: `INSERT INTO connector_hosts (user_id, machine_id, hello_rev, hello_at, hello_json, triggers_json,
              triggers_truncated, unread_hook_ids_json, events_seq, unsettled_listed)
            VALUES (?, ?, 1, ?, ?, ?, ?, ?, -1, 0)
            ON CONFLICT(user_id, machine_id) DO UPDATE SET hello_rev = hello_rev + 1,
              hello_at = excluded.hello_at, hello_json = excluded.hello_json,
              triggers_json = excluded.triggers_json, triggers_truncated = excluded.triggers_truncated,
              unread_hook_ids_json = excluded.unread_hook_ids_json, events_seq = -1, unsettled_listed = 0
            RETURNING hello_rev`,
      args: [
        userId,
        machineId,
        now,
        JSON.stringify(storedHello(hello)),
        hello.triggers ? JSON.stringify(hello.triggers) : null,
        hello.triggersTruncated === undefined ? null : hello.triggersTruncated ? 1 : 0,
        hello.unreadHookIds ? JSON.stringify(hello.unreadHookIds) : null
      ]
    }
  ]
  if (bots) {
    statements.push({
      sql: 'DELETE FROM connector_host_bots WHERE user_id = ? AND machine_id = ?',
      args: [userId, machineId]
    })
    // A repeated id keeps its last listing.
    for (const bot of new Map(bots.map((entry) => [entry.id, entry])).values()) {
      statements.push({
        sql: 'INSERT INTO connector_host_bots (user_id, machine_id, bot_id, bot_json) VALUES (?, ?, ?, ?)',
        args: [userId, machineId, bot.id, JSON.stringify(bot)]
      })
    }
  }
  const db = await getDatabase()
  const results = await db.batch(statements, 'write')
  const helloRev = Number(results[0]?.rows[0]?.hello_rev)
  const webhookTombstones = await syncHooksWithHello(caller, hello, now)
  const wake = connectorWakeOffer(hello.features)
  return {
    helloRev,
    features: connectorCloudFeatures(),
    ...(webhookTombstones.length > 0 ? { webhookTombstones } : {}),
    ...(wake ? { wake } : {})
  }
}
