import type { SchemaMigration } from '../schema-migrations'

export const MIGRATION_0006_FEEDBACK: SchemaMigration = {
  id: '0006_feedback',
  statements: [
    // What the desktop's feedback dialog and the phone's connection diagnostics send (POST /v1/feedback).
    `CREATE TABLE feedback_submissions (
        id TEXT PRIMARY KEY,
        submission_type TEXT NOT NULL,
        feedback TEXT NOT NULL,
        github_login TEXT,
        github_email TEXT,
        app_version TEXT,
        platform TEXT,
        os_release TEXT,
        arch TEXT,
        diagnostic_bundle TEXT,
        images_json TEXT,
        created_at INTEGER NOT NULL
      )`,
    'CREATE INDEX feedback_submissions_created ON feedback_submissions (created_at)'
  ]
}
