import { CLAUDE_AI_SESSION_PARTITION } from '../../shared/artifacts/claude-artifacts'

/** The artifact panel's claude.ai view: only claude.ai over https, only in its own session partition. */
export function isAdmissibleClaudeAiAttach(partition: string, src: string): boolean {
  if (partition !== CLAUDE_AI_SESSION_PARTITION) {
    return false
  }
  try {
    const url = new URL(src)
    return url.protocol === 'https:' && url.hostname === 'claude.ai' && !url.username
  } catch {
    return false
  }
}
