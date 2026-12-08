import type { Options as ClaudeAgentSdkOptions } from '@anthropic-ai/claude-agent-sdk'

// The guard asks Topo before each edit (a step may forbid edits); capture hands Topo each Harness subagent's exact prompt and reply.
const HARNESS_GUARD_SETTINGS = JSON.stringify({
  hooks: {
    PreToolUse: [
      {
        matcher: 'Edit|Write|MultiEdit|NotebookEdit',
        hooks: [{ type: 'command', command: '"$TOPO_CLI_COMMAND" harness guard' }]
      }
    ],
    PostToolUse: [
      {
        matcher: 'Agent|Task',
        hooks: [{ type: 'command', command: '"$TOPO_CLI_COMMAND" harness capture' }]
      }
    ]
  }
})

/** What a chat that drives a Harness flow adds: its instructions plus the edit guard. */
export async function claudeHarnessLaunchOptions(
  resolve: ((workspaceId: string, sessionId: string) => Promise<string | null>) | undefined,
  record: { sessionId: string; location: { workspaceId: string } }
): Promise<{ append: string | null; extraArgs: Record<string, string> }> {
  const append = (await resolve?.(record.location.workspaceId, record.sessionId)) ?? null
  return append
    ? { append, extraArgs: { settings: HARNESS_GUARD_SETTINGS } }
    : { append: null, extraArgs: {} }
}

/** Appends the Harness instructions after the chat's own appended system prompt. */
export function withHarnessSystemPrompt<T extends Pick<ClaudeAgentSdkOptions, 'systemPrompt'>>(
  options: T,
  append: string | null
): T {
  if (!append) {
    return options
  }
  const prior =
    typeof options.systemPrompt === 'object' &&
    !Array.isArray(options.systemPrompt) &&
    'append' in options.systemPrompt
      ? options.systemPrompt.append
      : undefined
  return {
    ...options,
    systemPrompt: {
      type: 'preset',
      preset: 'claude_code',
      append: [prior, append].filter(Boolean).join('\n\n')
    }
  }
}
