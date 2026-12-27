// A bot that lives on several hosts of one account: the host with its turn sends the others a copy of
// what it is, remembers and is doing, so any of them can go on from the same step.
import * as z from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import { BotSchema } from '../bots/core/bot-record-schemas'

export const BOT_MIRROR_RUNTIME_CAPABILITY = 'bot-mirror.v1' as const

export const BOT_MIRROR_METHODS = {
  /** Holder to backup: here is the newest state; which files do you lack? */
  offer: 'botMirror.offer',
  file: 'botMirror.file',
  /** Holder to backup: every file arrived; make it the copy. */
  settle: 'botMirror.settle',
  /** Holder to backup: the bot no longer lives there. */
  leave: 'botMirror.leave',
  /** Backup to holder: the owner wants the bot here now. */
  askTurn: 'botMirror.askTurn',
  /** The owner's own calls on any host. */
  status: 'botMirror.status',
  share: 'botMirror.share',
  setHosts: 'botMirror.setHosts',
  handOver: 'botMirror.handOver',
  unshare: 'botMirror.unshare',
  /** The account's computers a bot can live on, as this host knows them. */
  computers: 'botMirror.computers'
} as const

export const BOT_MIRROR_DEFAULT_TAKEOVER_MS = 5 * 60_000
export const BOT_MIRROR_MIN_TAKEOVER_MS = 60_000
export const BOT_MIRROR_MAX_TAKEOVER_MS = 24 * 60 * 60_000
export const BOT_MIRROR_MAX_HOSTS = 8
export const BOT_MIRROR_CHUNK_BYTES = 384 * 1024
export const BOT_MIRROR_MAX_FILE_BYTES = 32 * 1024 * 1024
export const BOT_MIRROR_MAX_FILES = 4000

/** What a copy carries in the home: who the bot is, its memory and its own skills. */
export const BOT_MIRROR_HOME_FILES = ['SOUL.md', 'MEMORY.md', 'avatar.png'] as const
export const BOT_MIRROR_HOME_FOLDERS = ['memory', 'skills'] as const
/** Not in the home: what the holder writes for the copy alone. */
export const BOT_MIRROR_STATE_FOLDER = '.mirror'
export const BOT_MIRROR_CHAT_FILE = `${BOT_MIRROR_STATE_FOLDER}/chat.md`
export const BOT_MIRROR_STATE_FILE = `${BOT_MIRROR_STATE_FOLDER}/state.json`

/** Settings a copy shares; links to Slack, GitHub and other services stay on the host they were made on. */
export const BotMirrorSettingsSchema = lazyZodSchema(() =>
  BotSchema.pick({
    name: true,
    agent: true,
    avatar: true,
    avatarColor: true,
    avatarOutfit: true,
    permissionMode: true,
    launch: true,
    notifications: true,
    lookAround: true,
    tidyUp: true,
    itemsStale: true,
    actionRules: true,
    maxWorkers: true
  })
)
export type BotMirrorSettings = z.infer<typeof BotMirrorSettingsSchema>

const MachineId = lazyZodSchema(() => z.string().min(1).max(128))
const Sha256 = lazyZodSchema(() => z.string().regex(/^[0-9a-f]{64}$/))
export const BotMirrorPathSchema = lazyZodSchema(() =>
  z
    .string()
    .min(1)
    .max(512)
    .refine(
      (path) =>
        !path.startsWith('/') &&
        !path.includes('\\') &&
        path.split('/').every((part) => part !== '' && part !== '.' && part !== '..'),
      'not a relative path'
    )
)

export const BotMirrorHostSchema = lazyZodSchema(() =>
  z.object({ machineId: MachineId, label: z.string().max(200) })
)
export type BotMirrorHost = z.infer<typeof BotMirrorHostSchema>

export const BotMirrorFileSchema = lazyZodSchema(() =>
  z.object({
    path: BotMirrorPathSchema,
    sha256: Sha256,
    size: z.number().int().nonnegative().max(BOT_MIRROR_MAX_FILE_BYTES)
  })
)
export type BotMirrorFile = z.infer<typeof BotMirrorFileSchema>

/** A workspace the bot was working in, and where its code waits on the receiving host. */
export const BotMirrorWorkSchema = lazyZodSchema(() =>
  z.object({
    name: z.string().max(400),
    repo: z.string().max(400),
    branch: z.string().max(400),
    commit: z.string().max(64),
    /** Uncommitted paths the copy carries. */
    uncommitted: z.array(z.string().max(1024)).max(200),
    /** Where a host that received the code keeps it (`git rev-parse` it there to check). */
    receivedRef: z.string().max(400)
  })
)
export type BotMirrorWork = z.infer<typeof BotMirrorWorkSchema>

export const BotMirrorItemSchema = lazyZodSchema(() =>
  z.object({
    number: z.number().int(),
    title: z.string().max(2000),
    status: z.string().max(40),
    note: z.string().max(4000).nullable()
  })
)
export type BotMirrorItem = z.infer<typeof BotMirrorItemSchema>

/** What the bot was doing as the holder last saw it. */
export const BotMirrorStateSchema = lazyZodSchema(() =>
  z.object({
    holderLabel: z.string().max(200),
    capturedAt: z.number(),
    working: z.boolean(),
    /** The owner's newest message in its Home, so a takeover knows what was asked. */
    lastAsk: z.string().max(20_000).nullable(),
    work: z.array(BotMirrorWorkSchema).max(50),
    items: z.array(BotMirrorItemSchema).max(500)
  })
)
export type BotMirrorState = z.infer<typeof BotMirrorStateSchema>

export const BotMirrorMetaSchema = lazyZodSchema(() =>
  z.object({
    mirrorId: z.uuid(),
    hosts: z.array(BotMirrorHostSchema).min(1).max(BOT_MIRROR_MAX_HOSTS),
    takeoverAfterMs: z
      .number()
      .int()
      .min(BOT_MIRROR_MIN_TAKEOVER_MS)
      .max(BOT_MIRROR_MAX_TAKEOVER_MS),
    holderMachineId: MachineId
  })
)
export type BotMirrorMeta = z.infer<typeof BotMirrorMetaSchema>

export const BotMirrorOfferParams = lazyZodSchema(() =>
  z.object({
    meta: BotMirrorMetaSchema,
    settings: BotMirrorSettingsSchema,
    revision: z.number().int().positive(),
    contentHash: Sha256,
    files: z.array(BotMirrorFileSchema).max(BOT_MIRROR_MAX_FILES)
  })
)
export type BotMirrorOffer = z.infer<typeof BotMirrorOfferParams>
export const BotMirrorOfferAnswerSchema = lazyZodSchema(() =>
  z.object({ botId: z.string(), need: z.array(z.string()), contentHash: z.string().nullable() })
)
export type BotMirrorOfferAnswer = z.infer<typeof BotMirrorOfferAnswerSchema>

export const BotMirrorFileParams = lazyZodSchema(() =>
  z.object({
    mirrorId: z.uuid(),
    path: BotMirrorPathSchema,
    offset: z.number().int().nonnegative(),
    contentBase64: z.base64().max(Math.ceil(BOT_MIRROR_CHUNK_BYTES / 3) * 4)
  })
)

export const BotMirrorSettleParams = lazyZodSchema(() =>
  z.object({ mirrorId: z.uuid(), revision: z.number().int().positive(), contentHash: Sha256 })
)

export const BotMirrorIdParams = lazyZodSchema(() => z.object({ mirrorId: z.uuid() }))

export const BotMirrorAskTurnParams = lazyZodSchema(() =>
  z.object({ mirrorId: z.uuid(), machineId: MachineId })
)

export const BotMirrorShareParams = lazyZodSchema(() =>
  z.object({
    botId: z.string().min(1),
    /** The other hosts, by account machine id, in takeover order. */
    hosts: z
      .array(MachineId)
      .min(1)
      .max(BOT_MIRROR_MAX_HOSTS - 1),
    takeoverAfterMs: z
      .number()
      .int()
      .min(BOT_MIRROR_MIN_TAKEOVER_MS)
      .max(BOT_MIRROR_MAX_TAKEOVER_MS)
      .optional()
  })
)

export const BotMirrorBotParams = lazyZodSchema(() => z.object({ botId: z.string().min(1) }))

export const BotMirrorHandOverParams = lazyZodSchema(() =>
  z.object({ botId: z.string().min(1), to: MachineId })
)

export type BotMirrorHostView = BotMirrorHost & {
  self: boolean
  holder: boolean
  online: boolean | null
  /** The newest state it has, against the holder's. */
  syncedRevision: number | null
  /** Ready to take over: it has a copy and can be reached by the cloud. */
  ready: boolean
}

/** How the owner sees one shared bot from this host. */
export type BotMirrorView = {
  botId: string
  mirrorId: string
  takeoverAfterMs: number
  hosts: BotMirrorHostView[]
  holderMachineId: string | null
  /** This host's side: working, waiting on another host, or stopped. */
  here: 'working' | 'elsewhere' | 'checking' | 'offline' | 'handing-over'
  revision: number
  /** When this host's copy last changed. */
  copiedAt: number | null
  /** Takeover is off: not signed in to a Topo Cloud that arbitrates turns. */
  cloudOff: boolean
}

export type BotMirrorComputer = { machineId: string; label: string; online: boolean; self: boolean }

export type BotMirrorStatus = { machineId: string | null; bots: BotMirrorView[] }
