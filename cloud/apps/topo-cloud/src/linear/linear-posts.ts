// Posting into Linear as Topo's app: a comment on an issue (named as the bot), or an activity in an
// agent session. A retry key posts once: Linear takes the id we derive from it, and we keep the answer.
import { linearIssueIdFor } from '@topo-cloud/connector-contract'
import { getDatabase } from '../database/topo-cloud-database'
import { linearGraphql } from './linear-api'
import type { LinearConfig } from './linear-config'
import { withLinearAppToken } from './linear-workspaces'

export type LinearPosted = { messageId: string; url: string | null }

// An agent activity's kinds this cloud posts.
export type LinearActivityType = 'thought' | 'response' | 'error'

// A post with no account behind it (a note to someone no bot takes) is kept by Linear-Delivery alone.
async function postedBefore(userId: string | null, postKey: string): Promise<LinearPosted | null> {
  if (userId === null) {
    return null
  }
  const db = await getDatabase()
  const row = (
    await db.execute({
      sql: 'SELECT message_id, url FROM linear_posts WHERE user_id = ? AND post_key = ?',
      args: [userId, postKey]
    })
  ).rows[0]
  return row
    ? { messageId: String(row.message_id), url: row.url === null ? null : String(row.url) }
    : null
}

async function rememberPost(
  userId: string | null,
  postKey: string,
  posted: LinearPosted,
  now: number
): Promise<void> {
  if (userId === null) {
    return
  }
  const db = await getDatabase()
  await db.execute({
    sql: `INSERT INTO linear_posts (user_id, post_key, message_id, url, created_at) VALUES (?, ?, ?, ?, ?)
          ON CONFLICT DO NOTHING`,
    args: [userId, postKey, posted.messageId, posted.url, now]
  })
}

const CREATE_COMMENT = `mutation TopoComment($input: CommentCreateInput!) {
  commentCreate(input: $input) { success comment { id url } }
}`

const CREATE_ACTIVITY = `mutation TopoActivity($input: AgentActivityCreateInput!) {
  agentActivityCreate(input: $input) { success agentActivity { id } }
}`

/** A comment on the issue (its id, not its key) as the app, shown under the bot's name. */
export async function postLinearComment(
  config: LinearConfig,
  input: {
    userId: string | null
    postKey: string
    workspaceId: string
    issueId: string
    body: string
    botName?: string
  },
  now = Date.now()
): Promise<LinearPosted> {
  const earlier = await postedBefore(input.userId, input.postKey)
  if (earlier) {
    return earlier
  }
  const answer = await withLinearAppToken(config, input.workspaceId, (token) =>
    linearGraphql<{
      commentCreate: { success: boolean; comment: { id: string; url: string | null } }
    }>(token, CREATE_COMMENT, {
    input: {
      id: linearIssueIdFor(`comment:${input.userId ?? ''}:${input.postKey}`),
      issueId: input.issueId,
      body: input.body,
      ...(input.botName ? { createAsUser: input.botName } : {})
    }
    })
  )
  const posted = {
    messageId: answer.commentCreate.comment.id,
    url: answer.commentCreate.comment.url ?? null
  }
  await rememberPost(input.userId, input.postKey, posted, now)
  return posted
}

/** An activity in an agent session: a thought while it starts, the bot's response, or an error. */
export async function postLinearActivity(
  config: LinearConfig,
  input: {
    userId: string | null
    postKey: string
    workspaceId: string
    agentSessionId: string
    type: LinearActivityType
    body: string
  },
  now = Date.now()
): Promise<LinearPosted> {
  const earlier = await postedBefore(input.userId, input.postKey)
  if (earlier) {
    return earlier
  }
  const answer = await withLinearAppToken(config, input.workspaceId, (token) =>
    linearGraphql<{
      agentActivityCreate: { success: boolean; agentActivity: { id: string } }
    }>(token, CREATE_ACTIVITY, {
    input: {
      id: linearIssueIdFor(`activity:${input.userId ?? ''}:${input.postKey}`),
      agentSessionId: input.agentSessionId,
      content: { type: input.type, body: input.body }
    }
    })
  )
  const posted = { messageId: answer.agentActivityCreate.agentActivity.id, url: null }
  await rememberPost(input.userId, input.postKey, posted, now)
  return posted
}
