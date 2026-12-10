// Package archives kept in Turso: one row per 256 KB chunk, so no single statement nears a request limit.
import { createHash } from 'node:crypto'
import { newRecordId } from '../auth/opaque-tokens'
import { getDatabase } from '../database/topo-cloud-database'

const CHUNK_BYTES = 256 * 1024

export async function putStoredBlob(ownerUserId: string, bytes: Buffer, now = Date.now()): Promise<string> {
  const db = await getDatabase()
  const id = newRecordId('blob')
  const statements = [
    {
      sql: 'INSERT INTO stored_blobs (id, owner_user_id, byte_size, sha256, created_at) VALUES (?, ?, ?, ?, ?)',
      args: [id, ownerUserId, bytes.length, createHash('sha256').update(bytes).digest('hex'), now]
    }
  ]
  for (let offset = 0, idx = 0; offset < bytes.length || idx === 0; offset += CHUNK_BYTES, idx += 1) {
    statements.push({
      sql: 'INSERT INTO stored_blob_chunks (blob_id, idx, data) VALUES (?, ?, ?)',
      args: [id, idx, new Uint8Array(bytes.subarray(offset, offset + CHUNK_BYTES))] as never
    })
  }
  await db.batch(statements, 'write')
  return id
}

export async function readStoredBlob(id: string): Promise<Buffer | null> {
  const db = await getDatabase()
  const head = (await db.execute({ sql: 'SELECT byte_size FROM stored_blobs WHERE id = ?', args: [id] })).rows[0]
  if (!head) {
    return null
  }
  const rows = (
    await db.execute({ sql: 'SELECT data FROM stored_blob_chunks WHERE blob_id = ? ORDER BY idx', args: [id] })
  ).rows
  const bytes = Buffer.concat(rows.map((row) => Buffer.from(row.data as ArrayBuffer)))
  return bytes.length === Number(head.byte_size) ? bytes : null
}

export async function deleteStoredBlobs(ids: readonly string[]): Promise<void> {
  if (ids.length === 0) {
    return
  }
  const db = await getDatabase()
  await db.batch(
    ids.flatMap((id) => [
      { sql: 'DELETE FROM stored_blob_chunks WHERE blob_id = ?', args: [id] },
      { sql: 'DELETE FROM stored_blobs WHERE id = ?', args: [id] }
    ]),
    'write'
  )
}
