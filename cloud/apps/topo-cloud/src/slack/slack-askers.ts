// Who may ask a bot in Slack (D12): its owner there (the Slack user whose grant made its app, or one
// the account linked by Sign in with Slack) and the people the owner added for that workspace.
import type { ConnectorBot } from '@topo-cloud/connector-contract'
import { getDatabase } from '../database/topo-cloud-database'
import type { SlackBotApp } from './slack-bot-app-records'
import { asSlackBot } from './slack-bot-app-records'
import { slackObject, slackString } from './slack-web-api'

export async function slackOwnerIds(app: SlackBotApp): Promise<Set<string>> {
  const db = await getDatabase()
  const linked = (
    await db.execute({
      sql: 'SELECT slack_user_id FROM slack_links WHERE user_id = ? AND team_id = ?',
      args: [app.userId, app.teamId]
    })
  ).rows.map((row) => String(row.slack_user_id))
  return new Set([app.ownerSlackUserId, ...linked])
}

/** The bot's Slack people for this workspace: its Slack list, and the workspace's own row. */
export function slackBotMembers(bot: ConnectorBot, teamId: string): string[] {
  const rows = (bot.sharedAppWorkspaces ?? []).filter(
    (workspace) => workspace.source === 'slack' && workspace.workspaceId === teamId
  )
  return [...bot.members, ...rows.flatMap((row) => row.members)]
}

export type SlackAskerRole = 'owner' | 'member' | null

export async function slackAskerRole(
  app: SlackBotApp,
  bot: ConnectorBot,
  slackUserId: string
): Promise<SlackAskerRole> {
  if ((await slackOwnerIds(app)).has(slackUserId)) {
    return 'owner'
  }
  return slackBotMembers(bot, app.teamId).includes(slackUserId) ? 'member' : null
}

export type SlackPerson = { name?: string; avatarUrl?: string; handle?: string; realName?: string }

/** A person's display name and picture; nothing when Slack can't say. */
export async function slackPerson(app: SlackBotApp, userId: string): Promise<SlackPerson> {
  try {
    const user = slackObject((await asSlackBot(app, 'users.info', { user: userId })).user)
    const profile = slackObject(user.profile)
    const name =
      slackString(profile.display_name) ?? slackString(user.real_name) ?? slackString(user.name)
    const avatarUrl = slackString(profile.image_192) ?? slackString(profile.image_72)
    return {
      ...(name ? { name: name.slice(0, 200) } : {}),
      ...(avatarUrl?.startsWith('https://') ? { avatarUrl } : {}),
      ...(slackString(user.name) ? { handle: slackString(user.name) } : {}),
      ...(slackString(user.real_name) ? { realName: slackString(user.real_name) } : {})
    }
  } catch {
    return {}
  }
}
