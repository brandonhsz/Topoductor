/** Thread names: crash reports and native samples show these instead of "WorkerThread". */
export type WorkerThreadRole =
  | 'topo-agent-identity'
  | 'topo-imessage'
  | 'topo-bots-db'
  | 'topo-browser-extension-manifest'
  | 'topo-child-process-spawner'
  | 'topo-claude-profile-setup'
  | 'topo-claude-rewind-transcript'
  | 'topo-codex-account-copies'
  | 'topo-codex-history-disk-usage'
  | 'topo-codex-project-trust'
  | 'topo-codex-rollout-references'
  | 'topo-command-path-directory'
  | 'topo-cookie-source-sites'
  | 'topo-environment-store'
  | 'topo-foreign-sqlite-reader'
  | 'topo-github-cache-writer'
  | 'topo-google-pdf-text'
  | 'topo-hang-pressure'
  | 'topo-journal-checkpoint'
  | 'topo-journal-sql-reader'
  | 'topo-journal-sql-writer'
  | 'topo-main-thread-hang-watchdog'
  | 'topo-markdown-account-home'
  | 'topo-missing-path-look'
  | 'topo-opencode-sqlite-reader'
  | 'topo-orchestration-checkpoint'
  | 'topo-orchestration-reader'
  | 'topo-plugin-transpile'
  | 'topo-plugin-worker-parent-watchdog'
  | 'topo-page-metadata'
  | 'topo-port-scan'
  | 'topo-profile-state-backup'
  | 'topo-profile-state-writer'
  | 'topo-row-cache-checkpoint'
  | 'topo-screenshot-stitch'
  | 'topo-session-search'
  | 'topo-speech-migration'
  | 'topo-usage-scan'
  | 'topo-warp-theme-parser'
  | 'topo-workspace-space-scan'
  | 'topo-worktree-catalog'
  | 'topod-event-loop-watchdog'

// Linux comm cuts both journal SQL roles to "topo-journal-sq" after 15 bytes.
export function workerThreadName(role: WorkerThreadRole): string {
  if (process.platform === 'linux') {
    if (role === 'topo-journal-sql-reader') {
      return 'topo-journal-rd'
    }
    if (role === 'topo-journal-sql-writer') {
      return 'topo-journal-wr'
    }
  }
  return role
}
