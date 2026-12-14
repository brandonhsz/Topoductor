import { getDatabase } from '../database/topo-cloud-database'

export type OrganizationMembership = { orgId: string; name: string; role: string }

/** Personal organization first, then the rest by name. */
export async function listMemberships(userId: string): Promise<OrganizationMembership[]> {
  const db = await getDatabase()
  const result = await db.execute({
    sql: `SELECT o.id, o.name, m.role FROM memberships m JOIN organizations o ON o.id = m.org_id
          WHERE m.user_id = ? ORDER BY (o.personal_owner_user_id = m.user_id) DESC, o.name`,
    args: [userId]
  })
  return result.rows.map((row) => ({
    orgId: String(row.id),
    name: String(row.name),
    role: String(row.role)
  }))
}

export async function personalOrgId(userId: string): Promise<string> {
  const db = await getDatabase()
  const result = await db.execute({
    sql: 'SELECT id FROM organizations WHERE personal_owner_user_id = ?',
    args: [userId]
  })
  const row = result.rows[0]
  if (!row) {
    throw new Error('personal_org_missing')
  }
  return String(row.id)
}
