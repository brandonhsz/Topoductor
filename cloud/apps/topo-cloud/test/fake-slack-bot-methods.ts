import type { FakeSlack } from './fake-slack'

/** Methods called with an installed app's bot token. */
export function answerBotMethod(
  slack: FakeSlack,
  method: string,
  params: Record<string, string>
): Record<string, unknown> {
  switch (method) {
    case 'users.info': {
      const user = slack.users.get(params.user ?? '')
      return user
        ? {
            ok: true,
            user: {
              id: params.user,
              name: user.name.split(' ')[0]?.toLowerCase(),
              real_name: user.name,
              profile: {
                display_name: user.name,
                image_192: `https://avatars.slack.test/${params.user}.png`
              }
            }
          }
        : { ok: false, error: 'user_not_found' }
    }
    case 'users.list':
      return {
        ok: true,
        members: [...slack.users.entries()].map(([id, user]) => ({
          id,
          name: user.name.toLowerCase(),
          real_name: user.name,
          is_bot: user.isBot === true,
          profile: { display_name: user.name }
        })),
        response_metadata: { next_cursor: '' }
      }
    case 'chat.postMessage':
    case 'chat.postEphemeral': {
      const ts = slack.nextTs()
      slack.posted.push({
        channel: params.channel ?? '',
        ts,
        text: params.markdown_text ?? params.text ?? '',
        ...(params.thread_ts ? { threadTs: params.thread_ts } : {}),
        ...(params.blocks ? { blocks: JSON.parse(params.blocks) } : {})
      })
      return {
        ok: true,
        channel: params.channel,
        ts,
        ...(method === 'chat.postEphemeral' ? { message_ts: ts } : {})
      }
    }
    case 'chat.update':
      slack.posted.push({
        channel: params.channel ?? '',
        ts: params.ts ?? '',
        text: `edited: ${params.text ?? ''}`
      })
      return { ok: true, channel: params.channel, ts: params.ts }
    case 'chat.delete':
      return { ok: true, channel: params.channel, ts: params.ts }
    case 'reactions.add':
    case 'reactions.remove':
      slack.reactions.push({
        channel: params.channel ?? '',
        timestamp: params.timestamp ?? '',
        name: params.name ?? '',
        ...(method === 'reactions.remove' ? { removed: true } : {})
      })
      return { ok: true }
    case 'conversations.open':
      return { ok: true, channel: { id: `D${(params.users ?? '').slice(1)}` } }
    case 'conversations.info': {
      const channel = slack.channels.get(params.channel ?? '')
      return channel
        ? {
            ok: true,
            channel: {
              id: params.channel,
              name: channel.name,
              is_member: channel.isMember,
              is_private: channel.isPrivate === true
            }
          }
        : { ok: false, error: 'channel_not_found' }
    }
    case 'conversations.join': {
      const channel = slack.channels.get(params.channel ?? '')
      if (channel) {
        channel.isMember = true
      }
      return { ok: true, channel: { id: params.channel } }
    }
    case 'conversations.list':
      return {
        ok: true,
        channels: [...slack.channels.entries()].map(([id, channel]) => ({
          id,
          name: channel.name
        })),
        response_metadata: { next_cursor: '' }
      }
    case 'conversations.history':
      return {
        ok: true,
        messages: (slack.history.get(params.channel ?? '') ?? []).toReversed(),
        has_more: false
      }
    case 'conversations.replies':
      return {
        ok: true,
        messages: (slack.history.get(params.channel ?? '') ?? []).filter(
          (message) => message.ts === params.ts || message.thread_ts === params.ts
        )
      }
    default:
      return { ok: false, error: 'unknown_method' }
  }
}
