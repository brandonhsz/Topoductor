// The Slack verbs on one resolved place: react, read, post, check, edit and delete.
import { parseConnectorRef, type ConnectorActionRequest } from '@topo-cloud/connector-contract'
import { randomBytes } from 'node:crypto'
import {
  channelLabel,
  placeRef,
  Refusal,
  type Place,
  type SlackActionResult as Result
} from './slack-action-places'
import { asSlackBot } from './slack-bot-app-records'
import { postAsBot } from './slack-bot-posts'
import { slackPlaceOf, slackRef } from './slack-threads'
import { SlackApiError, slackObject, slackString } from './slack-web-api'

const REACTION_NAMES: Record<string, string> = {
  '👍': '+1',
  '👎': '-1',
  '🎉': 'tada',
  '👀': 'eyes',
  '✅': 'white_check_mark',
  '❤️': 'heart',
  '🚀': 'rocket',
  '🙏': 'pray',
  '😄': 'smile',
  '🔥': 'fire',
  '💯': '100',
  '❌': 'x',
  '⚠️': 'warning'
}

export async function react(place: Place, args: ConnectorActionRequest['args']): Promise<Result> {
  const messageTs = place.messageTs ?? place.threadTs
  if (!messageTs || !args.emoji) {
    throw new Refusal('no_message', 'React needs a message ref and an emoji.')
  }
  const name = REACTION_NAMES[args.emoji] ?? args.emoji.replace(/^:|:$/g, '')
  try {
    await asSlackBot(place.app, args.remove ? 'reactions.remove' : 'reactions.add', {
      channel: place.channelId,
      timestamp: messageTs,
      name
    })
  } catch (error) {
    if (
      !(error instanceof SlackApiError && ['already_reacted', 'no_reaction'].includes(error.error))
    ) {
      throw error
    }
  }
  return { target: { ref: placeRef(place, messageTs), label: `:${name}:` } }
}

export async function read(place: Place, args: ConnectorActionRequest['args']): Promise<Result> {
  const limit = args.limit ?? 20
  const before = args.before ? parseConnectorRef(args.before)?.messageId : undefined
  const answer = place.threadTs
    ? await asSlackBot(place.app, 'conversations.replies', {
        channel: place.channelId,
        ts: place.threadTs,
        limit: 200,
        ...(before ? { latest: before } : {})
      })
    : await asSlackBot(place.app, 'conversations.history', {
        channel: place.channelId,
        limit,
        ...(before ? { latest: before } : {})
      })
  let raw = (Array.isArray(answer.messages) ? answer.messages : []).map(slackObject)
  raw = place.threadTs
    ? raw.filter((message) => !before || Number(message.ts) < Number(before))
    : raw.toReversed()
  const older = raw.length > limit || answer.has_more === true
  raw = raw.slice(-limit)
  const names = new Map<string, string>()
  for (const userId of new Set(raw.flatMap((message) => slackString(message.user) ?? []))) {
    try {
      const user = slackObject((await asSlackBot(place.app, 'users.info', { user: userId })).user)
      names.set(
        userId,
        slackString(slackObject(user.profile).display_name) ?? slackString(user.real_name) ?? userId
      )
    } catch {
      names.set(userId, userId)
    }
  }
  const messages = raw.flatMap((message) => {
    const ts = slackString(message.ts)
    if (!ts) {
      return []
    }
    const userId = slackString(message.user)
    const author = (userId && names.get(userId)) || slackString(message.username) || 'a bot'
    const text = slackString(message.text) ?? ''
    const files = (Array.isArray(message.files) ? message.files : [])
      .map(slackObject)
      .flatMap((file) => {
        const id = slackString(file.id)
        return id
          ? [
              {
                id,
                name: slackString(file.name) ?? id,
                ...(slackString(file.mimetype) ? { type: slackString(file.mimetype) } : {})
              }
            ]
          : []
      })
    const threadTs = place.threadTs ?? slackString(message.thread_ts)
    return [
      {
        ref: slackRef(place.app.teamId, place.channelId, threadTs, ts),
        label: `${author}: ${text.slice(0, 80)}`.slice(0, 200),
        author: author.slice(0, 200),
        text,
        at: Math.round(Number(ts) * 1000),
        ...(files.length > 0 ? { files } : {})
      }
    ]
  })
  const oldest = messages[0]
  return {
    target: { ref: placeRef(place), label: await channelLabel(place.app, place.channelId) },
    messages,
    ...(older && oldest ? { before: oldest.ref } : {})
  }
}

export async function post(place: Place, request: ConnectorActionRequest): Promise<Result> {
  const text = request.args.text
  if (!text) {
    throw new Refusal('no_text', 'Post needs text.')
  }
  if (request.args.postAt || request.args.card) {
    throw new Refusal('unsupported', 'This Topo Cloud posts at once, as text.')
  }
  const threadTs = place.threadTs ?? place.messageTs
  const woken =
    request.conversation?.source === 'slack' ? slackPlaceOf(request.conversation.externalId) : null
  if (woken && woken.channelId === place.channelId && (woken.threadTs ?? undefined) === threadTs) {
    throw new Refusal(
      'use_reply',
      'To answer the thread that woke you, use `topo bot reply`; a post there is refused.'
    )
  }
  const key = `post:${request.args.postId ?? randomBytes(16).toString('hex')}`
  const ts = await postAsBot(place.app, key, place.channelId, text, threadTs)
  return {
    target: {
      ref: slackRef(place.app.teamId, place.channelId, threadTs, ts),
      label: await channelLabel(place.app, place.channelId)
    }
  }
}

export async function check(place: Place, args: ConnectorActionRequest['args']): Promise<Result> {
  const info = slackObject(
    (await asSlackBot(place.app, 'conversations.info', { channel: place.channelId })).channel
  )
  const label =
    info.is_im === true ? 'a direct message' : `#${slackString(info.name) ?? place.channelId}`
  let member = info.is_member === true || info.is_im === true
  let joined = false
  if (!member && args.join && info.is_private !== true) {
    await asSlackBot(place.app, 'conversations.join', { channel: place.channelId })
    member = true
    joined = true
  }
  const howToJoin = member
    ? undefined
    : info.is_private === true
      ? `Invite the bot in Slack: /invite @${place.app.botUserId ? `<@${place.app.botUserId}>` : 'the bot'}`
      : 'Run `topo slack check <place> --join` to join this public channel.'
  return {
    target: { ref: placeRef(place), label },
    access: {
      member,
      canRead: member,
      canPost: member,
      ...(howToJoin ? { howToJoin } : {}),
      ...(joined ? { joined: true as const } : {})
    }
  }
}

export async function editOrDelete(place: Place, request: ConnectorActionRequest): Promise<Result> {
  const ts = place.messageTs ?? place.threadTs
  if (!ts) {
    throw new Refusal('no_message', 'Name one of the bot’s own messages by its ref.')
  }
  try {
    await asSlackBot(
      place.app,
      request.verb === 'edit' ? 'chat.update' : 'chat.delete',
      request.verb === 'edit'
        ? { channel: place.channelId, ts, text: request.args.text ?? '' }
        : { channel: place.channelId, ts }
    )
  } catch (error) {
    if (
      error instanceof SlackApiError &&
      ['cant_update_message', 'cant_delete_message'].includes(error.error)
    ) {
      throw new Refusal('not_own_message', 'Only messages the bot posted itself can be changed.')
    }
    throw error
  }
  return {
    target: { ref: placeRef(place, ts), label: await channelLabel(place.app, place.channelId) }
  }
}
