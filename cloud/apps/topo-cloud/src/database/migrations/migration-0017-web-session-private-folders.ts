import type { SchemaMigration } from '../schema-migrations'

export const MIGRATION_0017_WEB_SESSION_PRIVATE_FOLDERS: SchemaMigration = {
  id: '0017_web_session_private_folders',
  statements: [
    // Set when the session works in this person's own folder workspace on the host, shown no projects.
    'ALTER TABLE remote_web_sessions ADD COLUMN private_folder_name TEXT',
    // 1 when the host holds a private-folder session to its folder; older hosts would ignore the name.
    'ALTER TABLE web_session_hosts ADD COLUMN private_folders INTEGER NOT NULL DEFAULT 0'
  ]
}
