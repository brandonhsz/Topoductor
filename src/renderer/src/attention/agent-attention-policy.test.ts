import { describe, expect, it } from 'vitest'
import type { AgentAttentionSurface } from './agent-attention-contract'
import {
  applyAgentAttention,
  resolveAgentAttention,
  type AgentAttentionRequest,
  type AgentAttentionSink
} from './agent-attention-policy'

const WORKSPACE = 'wt-1'
const SUBJECT = 'tab-1:leaf-1'
const GROUP = 'tab-1'

function makeSurface(overrides: Partial<AgentAttentionSurface> = {}): AgentAttentionSurface {
  return {
    hasLiveSession: () => true,
    admitSurface: () => ({ admitted: true, groupId: GROUP }),
    isSurfaceViewed: () => false,
    isWorkspaceViewed: () => false,
    isWorkspaceActive: () => false,
    isWorkspaceMuted: () => false,
    resolveViewedSubjectKey: () => null,
    ...overrides
  }
}

function completion(overrides: Partial<AgentAttentionRequest> = {}): AgentAttentionRequest {
  return {
    subject: { workspaceId: WORKSPACE, surfaceKey: SUBJECT },
    reason: 'agent-completion',
    settlesTurn: true,
    hasFreshActivityEvidence: false,
    ...overrides
  }
}

function makeSink(): AgentAttentionSink & { calls: string[] } {
  const calls: string[] = []
  return {
    calls,
    unread: (write) =>
      calls.push(
        `unread:${write.workspaceId}:${write.subjectKey}:${write.groupId}:${write.reason}`
      ),
    requestDelivery: (request) => calls.push(`deliver:${request.workspaceId}:${request.subjectKey}`)
  }
}

describe('resolveAgentAttention for an agent blocked on a person', () => {
  it.each(['blocked', 'waiting'])(
    'lets a %s agent through a muted workspace, since it is stopped until a person answers',
    (agentState) => {
      const sink = makeSink()
      applyAgentAttention(
        resolveAgentAttention(
          completion({ agentState }),
          makeSurface({ isWorkspaceMuted: () => true })
        ),
        sink
      )
      expect(sink.calls).toEqual([
        `unread:${WORKSPACE}:${SUBJECT}:${GROUP}:agent-completion`,
        `deliver:${WORKSPACE}:${SUBJECT}`
      ])
    }
  )

  it.each(['done', 'working', undefined])(
    'keeps a muted workspace silent for an agent in state %s',
    (agentState) => {
      const decision = resolveAgentAttention(
        completion({ agentState }),
        makeSurface({ isWorkspaceMuted: () => true })
      )
      expect(decision).toEqual({ admitted: false, cause: 'muted-workspace' })
    }
  )

  it('still drops coordinator-only news from a blocked agent in a muted workspace', () => {
    const decision = resolveAgentAttention(
      completion({ agentState: 'blocked', coordinatorOnlyNews: true }),
      makeSurface({ isWorkspaceMuted: () => true })
    )
    expect(decision).toEqual({ admitted: false, cause: 'coordinator-only-news' })
  })
})
