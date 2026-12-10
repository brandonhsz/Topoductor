import type { LinearAsk } from './linear-asks'
import type { LinearConfig } from './linear-config'
import { postLinearActivity, postLinearComment, type LinearActivityType } from './linear-posts'

/** A short note back where the person asked: an activity in their session, or a comment. */
export async function noteToAsker(
  config: LinearConfig,
  ask: Pick<LinearAsk, 'workspaceId' | 'issue' | 'place' | 'key'>,
  userId: string | null,
  body: string,
  type: LinearActivityType = 'response'
): Promise<void> {
  try {
    await (ask.place.kind === 'session'
      ? postLinearActivity(config, {
          userId,
          postKey: `note:${ask.key}:${type}`,
          workspaceId: ask.workspaceId,
          agentSessionId: ask.place.sessionId,
          type,
          body
        })
      : postLinearComment(config, {
          userId,
          postKey: `note:${ask.key}`,
          workspaceId: ask.workspaceId,
          issueId: ask.issue.id,
          body
        }))
  } catch (error) {
    console.warn('[linear] could not post a note', error)
  }
}
