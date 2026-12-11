import { z } from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import { CLOUD_PROVIDER_IDS, CLOUD_RULE_KINDS } from '../cloud-accounts/cloud-account-types'

const Id = lazyZodSchema(() => z.string().trim().min(1).max(128))
const Provider = lazyZodSchema(() => z.enum(CLOUD_PROVIDER_IDS))
/** Provider tokens are URL-safe; anything else is a paste mistake, and keeps the keychain call injection-free. */
const Token = lazyZodSchema(() =>
  z
    .string()
    .trim()
    .min(8)
    .max(512)
    .regex(/^[A-Za-z0-9._~+/=-]+$/, 'Token has characters a provider token never has.')
)

/** Names the project: a repo id directly, or the caller's workspace (CLI inside a terminal). */
const ProjectTarget = lazyZodSchema(() =>
  z.object({
    repoId: Id.optional(),
    worktreeId: z.string().min(1).max(4096).optional(),
    sessionId: z.string().min(1).max(256).optional()
  })
)

export const CloudAccountsOverviewParams = lazyZodSchema(() => z.object({}).strict())

export const CloudProfileSaveParams = lazyZodSchema(() =>
  z
    .object({
      id: Id.optional(),
      name: z.string().trim().min(1).max(64),
      isDefault: z.boolean().optional()
    })
    .strict()
)

export const CloudIdParams = lazyZodSchema(() => z.object({ id: Id }).strict())

export const CloudTokenInspectParams = lazyZodSchema(() =>
  z.object({ provider: Provider, token: Token }).strict()
)

export const CloudAccountAddParams = lazyZodSchema(() =>
  z
    .object({
      profileId: Id,
      provider: Provider,
      token: Token,
      scopeId: z.string().trim().min(1).max(128)
    })
    .strict()
)

export const CloudRuleSaveParams = lazyZodSchema(() =>
  z
    .object({
      id: Id.optional(),
      kind: z.enum(CLOUD_RULE_KINDS),
      pattern: z.string().trim().min(1).max(512),
      profileId: Id
    })
    .strict()
)

export const CloudProjectParams = lazyZodSchema(() => ProjectTarget.strict())

export const CloudProjectPinParams = lazyZodSchema(() =>
  ProjectTarget.extend({
    /** A profile id or name; null unpins and lets rules decide again. */
    profile: z.string().trim().min(1).max(128).nullable()
  }).strict()
)

export const CloudProjectProviderParams = lazyZodSchema(() =>
  ProjectTarget.extend({
    provider: Provider,
    /** A profile id, `none` for no account, or null to follow the project's profile. */
    profileId: z.string().trim().min(1).max(128).nullable()
  }).strict()
)
