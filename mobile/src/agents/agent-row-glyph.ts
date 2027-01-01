import type { AgentSpinnerStatus } from './presentation/AgentSpinner'
import type { AgentDotState } from '../worktree/agent-lineage/agent-row-display'
import type { AgentListRow } from './agent-list-rows'

// The Home rollup glyph is the list's size; this maps a per-agent state onto its palette.
const GLYPH_STATUS: Record<AgentDotState, AgentSpinnerStatus> = {
  working: 'working',
  monitoring: 'monitoring',
  blocked: 'blocked',
  waiting: 'waiting',
  permission: 'permission',
  failed: 'failed',
  done: 'done',
  interrupted: 'interrupted',
  unconfirmed: 'unconfirmed',
  idle: 'inactive',
  unverifiable: 'inactive'
}

export const agentRowGlyph = (row: AgentListRow): AgentSpinnerStatus => GLYPH_STATUS[row.dotState]
