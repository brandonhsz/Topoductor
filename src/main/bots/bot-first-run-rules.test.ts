import { expect, it } from 'vitest'
import { stripAntigravityTopoContextPrefix } from '../../shared/agent-session/view/messages/antigravity-topo-context-prefix'
import { botFirstRunRules } from './bot-preamble'

it("ends the first-run rules where the owner's words begin", () => {
  for (const rules of [botFirstRunRules(true), botFirstRunRules(false)]) {
    expect(stripAntigravityTopoContextPrefix(`${rules}\n\nFix the login bug`)).toBe(
      'Fix the login bug'
    )
  }
})
