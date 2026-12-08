import { describe, expect, it } from 'vitest'
import { AcpAgentError } from '../transport/acp-errors'
import { ANTIGRAVITY_ACP_DIALECT } from './antigravity-dialect'
import {
  ANTIGRAVITY_POISONED_MODEL_MESSAGE,
  antigravityExecutorErrorWords,
  isAntigravityUnknownModelIdError
} from './antigravity-executor-error'

const KEY_DETAILS =
  '[map[@type:type.googleapis.com/google.rpc.ErrorInfo domain:googleapis.com metadata:map[service:generativelanguage.googleapis.com] reason:API_KEY_INVALID] map[@type:type.googleapis.com/google.rpc.LocalizedMessage locale:en-US message:API key not valid. Please pass a valid API key.]]'
// agy 1.5.5's line for a rejected Gemini API key, as a real chat received it.
const KEY_REJECTED = `⚠ agent executor error: generating and executing: Error 400, Message: API key not valid. Please pass a valid API key., Status: INVALID_ARGUMENT, Details: ${KEY_DETAILS}`

describe('antigravityExecutorErrorWords', () => {
  it("leads a rejected key with Google's sentence and keeps the whole line, broken at Status and Details", () => {
    expect(antigravityExecutorErrorWords(KEY_REJECTED)).toEqual({
      failureDetail: 'Google rejected the API key: API key not valid. Please pass a valid API key.',
      failureFrame: [
        '⚠ agent executor error: generating and executing: Error 400, Message: API key not valid. Please pass a valid API key.',
        'Status: INVALID_ARGUMENT',
        `Details: ${KEY_DETAILS}`
      ].join('\n')
    })
  })

  it('reads any Google API error the same way, with or without details', () => {
    expect(
      antigravityExecutorErrorWords(
        '⚠ agent executor error: generating and executing: Error 500, Message: The service is currently unavailable., Status: UNAVAILABLE, Details: []'
      )
    ).toEqual({
      failureDetail: 'Google returned an error: The service is currently unavailable.',
      failureFrame:
        '⚠ agent executor error: generating and executing: Error 500, Message: The service is currently unavailable.\nStatus: UNAVAILABLE\nDetails: []'
    })
    expect(
      antigravityExecutorErrorWords(
        '⚠ agent executor error: generating and executing: Error 401, Message: , Status: UNAUTHENTICATED'
      )
    ).toEqual({
      failureDetail: 'Google returned error 401 (UNAUTHENTICATED).',
      failureFrame:
        '⚠ agent executor error: generating and executing: Error 401, Message: \nStatus: UNAUTHENTICATED'
    })
  })

  it('names the key only when Google gives a key reason', () => {
    const consumer =
      "\u26a0 agent executor error: generating and executing: Error 403, Message: Method doesn't allow unregistered callers. Please use API Key or other form of API consumer identity to call this API., Status: PERMISSION_DENIED, Details: []"
    expect(antigravityExecutorErrorWords(consumer)?.failureDetail).toBe(
      "Google returned an error: Method doesn't allow unregistered callers. Please use API Key or other form of API consumer identity to call this API."
    )
    const expired = KEY_REJECTED.replace('API_KEY_INVALID', 'API_KEY_EXPIRED')
    expect(antigravityExecutorErrorWords(expired)?.failureDetail).toMatch(
      /^Google rejected the API key: /
    )
  })

  it('keeps a very long line as it is rather than parsing it', () => {
    const long = `\u26a0 agent executor error: ${'Error 400, Message: , Status: A, '.repeat(2_000)}Status: B`
    expect(antigravityExecutorErrorWords(long)).toBeUndefined()
  })

  it('fails fast on a near-limit line built to make the parse backtrack', () => {
    const lead = '\u26a0 agent executor error: '
    for (const unit of [
      'Error 400, Message: , Status: A, ',
      ', Status: A',
      'Error 400, Message: '
    ]) {
      const line = `${lead}${unit.repeat(Math.floor((16_000 - lead.length) / unit.length))}x`
      expect(line.length).toBeLessThanOrEqual(16_384)
      const started = performance.now()
      antigravityExecutorErrorWords(line)
      expect(performance.now() - started).toBeLessThan(100)
    }
  })

  it('leaves lines without that shape to the notice itself', () => {
    expect(
      antigravityExecutorErrorWords(
        '⚠ agent executor error: failed to create Gemini client: failed to find default credentials'
      )
    ).toBeUndefined()
    expect(antigravityExecutorErrorWords('API key not valid. Please pass a valid API key.')).toBe(
      undefined
    )
  })
})

describe('Antigravity poisoned model key', () => {
  it.each([
    new AcpAgentError(-32603, 'Internal error', {
      details:
        'failed to construct executor: unknown model key MODEL_PLACEHOLDER_M532: model not found'
    }),
    new AcpAgentError(-32603, 'unknown model key MODEL_PLACEHOLDER_M532: model not found', {
      details: 'Internal error'
    })
  ])('recognizes poisoned placeholder model RPC errors in data or message', (err) => {
    expect(ANTIGRAVITY_ACP_DIALECT.sessionLost?.(err, 'root')).toBe(true)
    expect(ANTIGRAVITY_ACP_DIALECT.promptErrorDetail?.(err)).toBe(
      ANTIGRAVITY_POISONED_MODEL_MESSAGE
    )
    expect(ANTIGRAVITY_ACP_DIALECT.replacesPoisonedSession?.(err)).toBe(true)
  })

  it('maps a poisoned model notice to the reset message', () => {
    const notice =
      '⚠ failed to construct executor: unknown model key MODEL_PLACEHOLDER_M532: model not found'
    expect(antigravityExecutorErrorWords(notice)).toEqual({
      failureDetail: ANTIGRAVITY_POISONED_MODEL_MESSAGE,
      failureFrame: notice
    })
  })

  it('matches refused exact, hyphen, and colon variants without false-matching unrelated prefixes', () => {
    expect(
      isAntigravityUnknownModelIdError(
        'Unknown model ID: magpie/copilot/claude-opus-4-6:low',
        'magpie/copilot/claude-opus-4-6'
      )
    ).toBe(true)
    expect(
      isAntigravityUnknownModelIdError(
        'Invalid params: Unknown model ID: magpie/copilot/claude-opus-4-6:high.',
        'magpie/copilot/claude-opus-4-6'
      )
    ).toBe(true)
    expect(
      isAntigravityUnknownModelIdError('Unknown model ID: gemini-4-neon-high', 'gemini-4-neon')
    ).toBe(true)
    expect(
      isAntigravityUnknownModelIdError('Unknown model ID: gemini-4-neon', 'gemini-4-neon')
    ).toBe(true)
    expect(
      isAntigravityUnknownModelIdError('Unknown model ID: gemini-4-neon2', 'gemini-4-neon')
    ).toBe(false)
    expect(
      isAntigravityUnknownModelIdError('Unknown model ID: gemini-4-neon:', 'gemini-4-neon')
    ).toBe(false)
    expect(
      isAntigravityUnknownModelIdError('Unknown model ID: gemini-4-neon-', 'gemini-4-neon')
    ).toBe(false)
    expect(
      isAntigravityUnknownModelIdError(
        'Unknown model ID: MODEL_PLACEHOLDER_M532',
        'MODEL_PLACEHOLDER_M532'
      )
    ).toBe(false)
  })
})
