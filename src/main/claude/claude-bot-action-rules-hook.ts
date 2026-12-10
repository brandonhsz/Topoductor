// A bot chat's action rules as a Claude PreToolUse hook: it beats allow rules and full access.
import type { HookCallback, Options as ClaudeAgentSdkOptions } from '@anthropic-ai/claude-agent-sdk'
import type { BotActionRules } from '../../shared/bots/bot-action-rules'
import { botActionToolDecision } from '../bots/bot-action-rules-guard'

/** Read at each call, so a rule changed mid-chat holds from the next command. A call no rule
 *  holds back gets no answer, leaving it to the chat's permission mode. */
export function claudeBotActionRulesOptions(
  rules: () => BotActionRules | undefined
): Pick<ClaudeAgentSdkOptions, 'hooks'> {
  const hook: HookCallback = async (input) => {
    if (input.hook_event_name !== 'PreToolUse') {
      return {}
    }
    const answer = botActionToolDecision(rules(), input.tool_name, input.tool_input)
    return answer
      ? {
          hookSpecificOutput: {
            hookEventName: 'PreToolUse',
            permissionDecision: answer.decision,
            permissionDecisionReason: answer.reason
          }
        }
      : {}
  }
  return { hooks: { PreToolUse: [{ hooks: [hook] }] } }
}
