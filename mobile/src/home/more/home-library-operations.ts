// The RPCs More's Skills, Plugins and Artifacts sections use, on the computer each shows.
import * as z from 'zod'
import type { RpcMethodName } from '../../../../src/shared/rpc-contract/rpc-params-catalog.generated'
import { bindDeferredRpcOperation, defineRpcOperation } from '../../transport/rpc/rpc-operation'
import {
  rpcResultVariant,
  type NamedRpcResultReader
} from '../../transport/rpc/rpc-operation-result-reader'
import { skillDiscoveryReplySchema } from '../../session/native-chat/composer/skills/mobile-native-chat-skill-reply-schema'
import { salvagingArray } from '../../../../src/shared/validation/zod-salvage'

function operation<Method extends RpcMethodName, Variant extends string, Value>(
  method: Method,
  read: NamedRpcResultReader<Variant, Value>
) {
  return bindDeferredRpcOperation(
    defineRpcOperation({
      name: method,
      method,
      acceptance: 'require-result-or-throw-message',
      barrier: 'after-caller-barrier',
      read
    })
  )
}

export type { DiscoveredSkill as PhoneSkill } from '../../../../src/shared/skills/discovery/skills'

export const homeSkillsRead = operation(
  'skills.discover',
  rpcResultVariant('home-skills', skillDiscoveryReplySchema)
)

const PluginSchema = z.looseObject({
  pluginKey: z.string(),
  consentFingerprint: z.string().nullable().catch(null),
  name: z.string(),
  version: z.string().catch(''),
  publisher: z.string().catch(''),
  description: z.string().optional().catch(undefined),
  status: z.string().catch('idle'),
  needsReconsent: z.boolean().catch(false),
  requiredByTeam: z.boolean().optional().catch(undefined),
  error: z.string().optional().catch(undefined),
  official: z.boolean().catch(false),
  bundled: z.boolean().catch(false)
})

export type PhonePlugin = z.output<typeof PluginSchema>

export const homePluginsRead = operation(
  'plugins.list',
  rpcResultVariant('home-plugins', salvagingArray(PluginSchema))
)
export const homePluginSetEnabled = operation(
  'plugins.setEnabled',
  rpcResultVariant('home-plugin-enabled', z.unknown())
)

const ArtifactSchema = z.looseObject({
  artifact: z.looseObject({
    slug: z.string(),
    title: z.string().nullable().catch(null),
    originalFileName: z.string().nullable().catch(null),
    updatedAt: z.string().catch(''),
    expiresAt: z.string().catch(''),
    deletedAt: z.string().nullable().catch(null)
  }),
  shareUrl: z.string()
})

export type PhoneArtifact = z.output<typeof ArtifactSchema>

const ArtifactsReplySchema = z.discriminatedUnion('status', [
  z.looseObject({
    status: z.literal('ok'),
    value: z.looseObject({
      artifacts: salvagingArray(ArtifactSchema),
      nextCursor: z.string().optional().catch(undefined)
    })
  }),
  z.looseObject({ status: z.literal('reconnect-required') }),
  z.looseObject({ status: z.literal('unconfigured'), message: z.string().catch('') })
])

export type PhoneArtifactsReply = z.output<typeof ArtifactsReplySchema>

export const homeArtifactsRead = operation(
  'artifacts.list',
  rpcResultVariant('home-artifacts', ArtifactsReplySchema)
)
