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

type InstructionsResolver = (workspaceId: string, sessionId: string) => Promise<string | null>

export type ClaudeInstructionResolvers = {
  /** Extra system instructions for this chat, e.g. the Harness flow it drives; null adds none. */
  resolveSystemAppend?: InstructionsResolver
  /** The owner's second brain for this chat's workspace; null adds none. */
  resolveBrainAppend?: InstructionsResolver
}

/** What a chat adds to its system prompt: its Harness flow (plus the edit guard) and the owner's
 *  second brain, which needs no guard. */
export async function claudeHarnessLaunchOptions(
  resolvers: {
    resolveSystemAppend?: InstructionsResolver
    resolveBrainAppend?: InstructionsResolver
  },
  record: { sessionId: string; location: { workspaceId: string } }
): Promise<{ append: string | null; extraArgs: Record<string, string> }> {
  const { workspaceId } = record.location
  const harness = (await resolvers.resolveSystemAppend?.(workspaceId, record.sessionId)) ?? null
  const brain = (await resolvers.resolveBrainAppend?.(workspaceId, record.sessionId)) ?? null
  const append = [harness, brain].filter(Boolean).join('\n\n') || null
  return { append, extraArgs: harness ? { settings: HARNESS_GUARD_SETTINGS } : {} }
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
