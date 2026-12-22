import type { Row } from '@libsql/client'
import { getDatabase } from '../database/topo-cloud-database'

export type BotTurnHost = {
  machineId: string
  syncedRevision: number
  seenAt: number | null
}

export type BotTurn = {
  mirrorId: string
  turn: number
  holderMachineId: string
  renewedAt: number
  takeoverAfterMs: number
  working: boolean
  revision: number
  offeredTo: string | null
  hosts: BotTurnHost[]
}

export type BotTurnBeat = {
  mirrorId: string
  /** The turn the caller believes it holds; null when it holds none. */
  turn: number | null
  /** In takeover order; only the holder's list is kept. */
  hosts: string[]
  takeoverAfterMs: number
  working: boolean
  /** The holder's newest state, or the newest a backup has copied. */
  revision: number
}

const WHERE_BOT = 'user_id = ? AND mirror_id = ?'

function toTurn(row: Row, hosts: BotTurnHost[]): BotTurn {
  return {
    mirrorId: String(row.mirror_id),
    turn: Number(row.turn),
    holderMachineId: String(row.holder_machine_id),
    renewedAt: Number(row.renewed_at),
    takeoverAfterMs: Number(row.takeover_after_ms),
    working: Number(row.working) === 1,
    revision: Number(row.revision),
    offeredTo: typeof row.offered_to === 'string' ? row.offered_to : null,
    hosts
  }
}

export async function readTurn(userId: string, mirrorId: string): Promise<BotTurn | null> {
  const db = await getDatabase()
  const [turn, hosts] = await db.batch(
    [
      { sql: `SELECT * FROM bot_turns WHERE ${WHERE_BOT}`, args: [userId, mirrorId] },
      {
        sql: `SELECT * FROM bot_turn_hosts WHERE ${WHERE_BOT} ORDER BY position`,
        args: [userId, mirrorId]
      }
    ],
    'read'
  )
  const row = turn?.rows[0]
  return row
    ? toTurn(
        row,
        (hosts?.rows ?? []).map((host) => ({
          machineId: String(host.machine_id),
          syncedRevision: Number(host.synced_revision),
          seenAt: host.seen_at === null ? null : Number(host.seen_at)
        }))
      )
    : null
}

/** Creates the turn for the first host to ask, and renews it for the host that holds it. */
export async function beatTurn(
  userId: string,
  machineId: string,
  beat: BotTurnBeat,
  now = Date.now()
): Promise<BotTurn> {
  const db = await getDatabase()
  await db.execute({
    sql: `INSERT INTO bot_turns (user_id, mirror_id, turn, holder_machine_id, renewed_at,
            takeover_after_ms, working, revision) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT (user_id, mirror_id) DO NOTHING`,
    args: [
      userId,
      beat.mirrorId,
      Math.max(1, beat.turn ?? 1),
      machineId,
      now,
      beat.takeoverAfterMs,
      beat.working ? 1 : 0,
      beat.revision
    ]
  })
  if (beat.turn !== null) {
    // A higher turn than the stored one was granted before the database failed over to an older copy.
    await db.execute({
      sql: `UPDATE bot_turns SET turn = ?, holder_machine_id = ?, renewed_at = ?,
              takeover_after_ms = ?, working = ?, revision = ?
            WHERE ${WHERE_BOT} AND ((turn = ? AND holder_machine_id = ?) OR turn < ?)`,
      args: [
        beat.turn,
        machineId,
        now,
        beat.takeoverAfterMs,
        beat.working ? 1 : 0,
        beat.revision,
        userId,
        beat.mirrorId,
        beat.turn,
        machineId,
        beat.turn
      ]
    })
  }
  const turn = await readTurn(userId, beat.mirrorId)
  if (!turn) {
    throw new Error('bot_turn_missing')
  }
  await saveHosts(userId, machineId, beat, turn, now)
  return (await readTurn(userId, beat.mirrorId)) ?? turn
}

async function saveHosts(
  userId: string,
  machineId: string,
  beat: BotTurnBeat,
  turn: BotTurn,
  now: number
): Promise<void> {
  const db = await getDatabase()
  const seen = {
    sql: `UPDATE bot_turn_hosts SET synced_revision = ?, seen_at = ? WHERE ${WHERE_BOT} AND machine_id = ?`,
    args: [beat.revision, now, userId, beat.mirrorId, machineId]
  }
  if (turn.holderMachineId !== machineId) {
    await db.execute(seen)
    return
  }
  const hosts = [...new Set([machineId, ...beat.hosts])]
  const ordered = beat.hosts.includes(machineId) ? [...new Set(beat.hosts)] : hosts
  const current = turn.hosts.map((host) => host.machineId)
  const changed = current.length !== ordered.length || current.some((id, i) => id !== ordered[i])
  await db.batch(
    [
      ...(changed
        ? [
            ...ordered.map((id, position) => ({
              sql: `INSERT INTO bot_turn_hosts (user_id, mirror_id, machine_id, position, synced_revision)
                    VALUES (?, ?, ?, ?, 0)
                    ON CONFLICT (user_id, mirror_id, machine_id) DO UPDATE SET position = excluded.position`,
              args: [userId, beat.mirrorId, id, position]
            })),
            {
              sql: `DELETE FROM bot_turn_hosts WHERE ${WHERE_BOT}
                    AND machine_id NOT IN (${ordered.map(() => '?').join(', ')})`,
              args: [userId, beat.mirrorId, ...ordered]
            }
          ]
        : []),
      seen
    ],
    'write'
  )
}

/** One conditional write decides, so two hosts asking for the same turn can't both get it. */
export async function claimTurn(
  userId: string,
  machineId: string,
  claim: { mirrorId: string; expectedTurn: number },
  now = Date.now()
): Promise<boolean> {
  const db = await getDatabase()
  const result = await db.execute({
    sql: `UPDATE bot_turns SET turn = turn + 1, holder_machine_id = ?, renewed_at = ?, offered_to = NULL
          WHERE ${WHERE_BOT} AND turn = ? AND holder_machine_id <> ?
            AND (offered_to = ? OR renewed_at + takeover_after_ms <= ?)
            AND EXISTS (SELECT 1 FROM bot_turn_hosts h WHERE h.user_id = bot_turns.user_id
                          AND h.mirror_id = bot_turns.mirror_id AND h.machine_id = ?)`,
    args: [
      machineId,
      now,
      userId,
      claim.mirrorId,
      claim.expectedTurn,
      machineId,
      machineId,
      now,
      machineId
    ]
  })
  return result.rowsAffected === 1
}

/** The holder hands its turn to one host; it has already stopped working when it asks. */
export async function offerTurn(
  userId: string,
  machineId: string,
  offer: { mirrorId: string; turn: number; to: string | null }
): Promise<boolean> {
  const db = await getDatabase()
  const result = await db.execute({
    sql: `UPDATE bot_turns SET offered_to = ?, working = 0
          WHERE ${WHERE_BOT} AND turn = ? AND holder_machine_id = ?`,
    args: [offer.to, userId, offer.mirrorId, offer.turn, machineId]
  })
  return result.rowsAffected === 1
}

/** The bot stops living on several hosts. Only its holder can say so. */
export async function endTurn(
  userId: string,
  machineId: string,
  mirrorId: string,
  turn: number
): Promise<boolean> {
  const db = await getDatabase()
  const [, ended] = await db.batch(
    [
      {
        sql: `DELETE FROM bot_turn_hosts WHERE ${WHERE_BOT} AND EXISTS (SELECT 1 FROM bot_turns t
                WHERE t.user_id = bot_turn_hosts.user_id AND t.mirror_id = bot_turn_hosts.mirror_id
                  AND t.turn = ? AND t.holder_machine_id = ?)`,
        args: [userId, mirrorId, turn, machineId]
      },
      {
        sql: `DELETE FROM bot_turns WHERE ${WHERE_BOT} AND turn = ? AND holder_machine_id = ?`,
        args: [userId, mirrorId, turn, machineId]
      }
    ],
    'write'
  )
  return ended?.rowsAffected === 1
}
