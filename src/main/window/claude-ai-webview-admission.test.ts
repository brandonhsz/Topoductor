import { describe, expect, it } from 'vitest'
import { CLAUDE_AI_SESSION_PARTITION } from '../../shared/artifacts/claude-artifacts'
import { isAdmissibleClaudeAiAttach } from './claude-ai-webview-admission'

describe('isAdmissibleClaudeAiAttach', () => {
  it('admits claude.ai pages in the claude.ai session partition', () => {
    expect(
      isAdmissibleClaudeAiAttach(
        CLAUDE_AI_SESSION_PARTITION,
        'https://claude.ai/artifact/5BLZHbn4X7qqgDZVKeZrDi'
      )
    ).toBe(true)
    expect(isAdmissibleClaudeAiAttach(CLAUDE_AI_SESSION_PARTITION, 'https://claude.ai/login')).toBe(
      true
    )
  })

  it('refuses other partitions, hosts, schemes and look-alikes', () => {
    const url = 'https://claude.ai/artifact/5BLZHbn4X7qqgDZVKeZrDi'
    expect(isAdmissibleClaudeAiAttach('persist:topo-browser', url)).toBe(false)
    expect(isAdmissibleClaudeAiAttach(CLAUDE_AI_SESSION_PARTITION, 'https://example.com/')).toBe(
      false
    )
    expect(
      isAdmissibleClaudeAiAttach(CLAUDE_AI_SESSION_PARTITION, 'https://claude.ai.evil.com/x')
    ).toBe(false)
    expect(isAdmissibleClaudeAiAttach(CLAUDE_AI_SESSION_PARTITION, 'http://claude.ai/x')).toBe(
      false
    )
    expect(
      isAdmissibleClaudeAiAttach(CLAUDE_AI_SESSION_PARTITION, 'https://user@claude.ai.evil.com/')
    ).toBe(false)
    expect(isAdmissibleClaudeAiAttach(CLAUDE_AI_SESSION_PARTITION, 'data:text/html,x')).toBe(false)
    expect(isAdmissibleClaudeAiAttach(CLAUDE_AI_SESSION_PARTITION, '')).toBe(false)
  })
})
