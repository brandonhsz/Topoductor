import { LibsqlError } from '@libsql/client'
import { getDatabase } from '../database/topo-cloud-database'
import { newRecordId } from '../auth/opaque-tokens'
import { hashPassword } from './password-hashing'

export type UserAccount = {
  id: string
  email: string
  displayName: string | null
  passwordHash: string
  createdAt: number
}

export const MIN_PASSWORD_LENGTH = 8
export const MAX_PASSWORD_LENGTH = 200

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase()
}

function toUserAccount(row: Record<string, unknown>): UserAccount {
  return {
    id: String(row.id),
    email: String(row.email),
    displayName: typeof row.display_name === 'string' ? row.display_name : null,
    passwordHash: String(row.password_hash),
    createdAt: Number(row.created_at)
  }
}

export async function findUserByEmail(email: string): Promise<UserAccount | null> {
  const db = await getDatabase()
  const result = await db.execute({
    sql: 'SELECT * FROM users WHERE email = ?',
    args: [normalizeEmail(email)]
  })
  const row = result.rows[0]
  return row ? toUserAccount(row) : null
}

export async function findUserById(userId: string): Promise<UserAccount | null> {
  const db = await getDatabase()
  const result = await db.execute({ sql: 'SELECT * FROM users WHERE id = ?', args: [userId] })
  const row = result.rows[0]
  return row ? toUserAccount(row) : null
}

export class EmailTakenError extends Error {
  constructor() {
    super('email_taken')
  }
}

/** Creates the account with its personal organization, which it owns. */
export async function createUserAccount(input: {
  email: string
  password: string
  displayName?: string
}): Promise<UserAccount> {
  const db = await getDatabase()
  const now = Date.now()
  const user: UserAccount = {
    id: newRecordId('usr'),
    email: normalizeEmail(input.email),
    displayName: input.displayName?.trim() || null,
    passwordHash: await hashPassword(input.password),
    createdAt: now
  }
  const orgId = newRecordId('org')
  try {
    await db.batch(
      [
        {
          sql: 'INSERT INTO users (id, email, display_name, password_hash, created_at) VALUES (?, ?, ?, ?, ?)',
          args: [user.id, user.email, user.displayName, user.passwordHash, now]
        },
        {
          sql: 'INSERT INTO organizations (id, name, personal_owner_user_id, created_at) VALUES (?, ?, ?, ?)',
          args: [orgId, 'Personal', user.id, now]
        },
        {
          sql: 'INSERT INTO memberships (org_id, user_id, role, created_at) VALUES (?, ?, ?, ?)',
          args: [orgId, user.id, 'owner', now]
        }
      ],
      'write'
    )
  } catch (error) {
    if (error instanceof LibsqlError && /UNIQUE/i.test(error.message)) {
      throw new EmailTakenError()
    }
    throw error
  }
  return user
}
