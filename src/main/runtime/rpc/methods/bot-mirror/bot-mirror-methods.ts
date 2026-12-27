// A bot on several hosts: copies between the account's own hosts, and the owner's controls.
import {
  BOT_MIRROR_METHODS,
  BotMirrorAskTurnParams,
  BotMirrorBotParams,
  BotMirrorFileParams,
  BotMirrorHandOverParams,
  BotMirrorIdParams,
  BotMirrorOfferParams,
  BotMirrorSettleParams,
  BotMirrorShareParams
} from '../../../../../shared/bot-mirror/bot-mirror-contract'
import { requireBotMirrorService as service } from '../../../../bot-mirror/bot-mirror-installed'
import { defineMethod } from '../../core'
import { ownerOnly } from '../bots/access/caller-gates'

const NOT_YOURS = 'Only the owner moves a bot between computers.'

export const BOT_MIRROR_RPC_METHODS = [
  defineMethod({
    name: BOT_MIRROR_METHODS.offer,
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'refused', teammate: 'refused' },
    params: BotMirrorOfferParams,
    handler: async (params) => service().receiver.offer(params)
  }),
  defineMethod({
    name: BOT_MIRROR_METHODS.file,
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'refused', teammate: 'refused' },
    params: BotMirrorFileParams,
    handler: async (params) => service().receiver.file(params)
  }),
  defineMethod({
    name: BOT_MIRROR_METHODS.settle,
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'refused', teammate: 'refused' },
    params: BotMirrorSettleParams,
    handler: async (params) => service().receiver.settle(params)
  }),
  defineMethod({
    name: BOT_MIRROR_METHODS.leave,
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'refused', teammate: 'refused' },
    params: BotMirrorIdParams,
    handler: async ({ mirrorId }) => ({ left: (await service().receiver.leave(mirrorId)) !== null })
  }),
  defineMethod({
    name: BOT_MIRROR_METHODS.askTurn,
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'refused', teammate: 'refused' },
    params: BotMirrorAskTurnParams,
    handler: async ({ mirrorId, machineId }, context) => {
      ownerOnly(context, NOT_YOURS)
      await service().askTurn(mirrorId, machineId)
      return { asked: true }
    }
  }),
  defineMethod({
    name: BOT_MIRROR_METHODS.status,
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'refused', teammate: 'refused' },
    params: null,
    handler: async () => service().status()
  }),
  defineMethod({
    name: BOT_MIRROR_METHODS.share,
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'refused', teammate: 'refused' },
    params: BotMirrorShareParams,
    handler: async ({ botId, hosts, takeoverAfterMs }, context) => {
      ownerOnly(context, NOT_YOURS)
      return service().share(botId, hosts, takeoverAfterMs)
    }
  }),
  defineMethod({
    name: BOT_MIRROR_METHODS.setHosts,
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'refused', teammate: 'refused' },
    params: BotMirrorShareParams,
    handler: async ({ botId, hosts, takeoverAfterMs }, context) => {
      ownerOnly(context, NOT_YOURS)
      return service().setHosts(botId, hosts, takeoverAfterMs)
    }
  }),
  defineMethod({
    name: BOT_MIRROR_METHODS.handOver,
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'refused', teammate: 'refused' },
    params: BotMirrorHandOverParams,
    handler: async ({ botId, to }, context) => {
      ownerOnly(context, NOT_YOURS)
      await service().handOver(botId, to)
      return { asked: true }
    }
  }),
  defineMethod({
    name: BOT_MIRROR_METHODS.unshare,
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'refused', teammate: 'refused' },
    params: BotMirrorBotParams,
    handler: async ({ botId }, context) => {
      ownerOnly(context, NOT_YOURS)
      await service().unshare(botId)
      return { unshared: true }
    }
  }),
  defineMethod({
    name: BOT_MIRROR_METHODS.computers,
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'refused', teammate: 'refused' },
    params: null,
    handler: async (_params, context) => {
      ownerOnly(context, NOT_YOURS)
      return service().computers()
    }
  })
]
