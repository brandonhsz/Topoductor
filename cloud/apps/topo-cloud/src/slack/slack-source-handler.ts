// Slack's entry in the connector's cross-source routes (connector-source-handlers.ts).
import type { ConnectorSourceHandler } from '../connector/connector-source-handlers'
import {
  decideSlackAccessRequest,
  listSlackAccessRequests,
  redeemSlackAccessRequest
} from './slack-access-requests'
import { isSlackInput, slackAction, slackCapabilities, slackPlaces } from './slack-actions'
import { setSlackBotAvatar } from './slack-bot-avatar'
import { postSlackBotMessage, postSlackReply } from './slack-bot-posts'
import { SLACK_CLOUD_FEATURES, slackSealingKey } from './slack-config'
import { listSlackLinks, unlinkSlack } from './slack-connect'
import { handleSlackConnectorEvents } from './slack-prompt-cards'

export const slackSourceHandler: ConnectorSourceHandler = {
  enabled: (env) => slackSealingKey(env) !== null,
  features: SLACK_CLOUD_FEATURES,
  reply: postSlackReply,
  act: slackAction,
  ownsActionInput: isSlackInput,
  capabilities: slackCapabilities,
  places: slackPlaces,
  links: { list: listSlackLinks, unlink: unlinkSlack },
  accessRequests: {
    list: listSlackAccessRequests,
    redeem: redeemSlackAccessRequest,
    decide: decideSlackAccessRequest
  },
  botPost: {
    claims: (body) => typeof body === 'object' && body !== null && 'channelId' in body,
    post: postSlackBotMessage
  },
  botAvatar: setSlackBotAvatar,
  events: handleSlackConnectorEvents
}
