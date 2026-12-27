// What a bot's versions save and put back: its SOUL.md, its own tools file, and its automations.
import { join } from 'node:path'
import { z } from 'zod'
import { lazyZodSchema } from '../../shared/schema/lazy-zod-schema'
import type { Bot } from '../../shared/bot-types'
import { BotToolServerSchema, type BotToolServer } from '../../shared/bot-tools'
import type { Automation } from '../../shared/automations/automation-definition'
import { botToolsPath } from './tools/bot-tools-path'
import {
  BOT_VERSION_PARTS,
  type BotVersion,
  type BotVersionAuthor,
  type BotVersionAutomation,
  BotVersionAutomationSchema,
  type BotVersionPart
} from '../../shared/bots/bot-versions'
import { botHomeFolder, type BotHomeFilesystem } from './workspaces/bot-home'
import type { BotVersionsStore } from './bot-versions-store'

type AutomationFields = Omit<BotVersionAutomation, 'id'>

/** What a version reads of an automation. */
export type VersionedAutomation = BotVersionAutomation &
  Pick<Automation, 'once'> & { bot?: { botId: string } }

export type BotVersionsDeps = {
  fs: Pick<BotHomeFilesystem, 'readText' | 'writeText' | 'replaceText'>
  automations: () => readonly VersionedAutomation[]
  updateAutomation: (id: string, updates: Partial<AutomationFields>) => Promise<unknown>
}

/** Writes a tools version through the bot tools file's own change, which keeps its sign-ins. */
export type BotToolServersWrite = (
  folder: string,
  servers: readonly BotToolServer[]
) => Promise<void>

const ToolsFileSchema = lazyZodSchema(() => z.object({ servers: z.array(BotToolServerSchema) }))

export type BotVersions = {
  /** Saves each part that changed since its newest version. Never rejects. */
  observe: (bot: Bot, by: BotVersionAuthor) => Promise<void>
  /** Newest first, after saving what changed since. */
  list: (bot: Bot) => Promise<BotVersion[]>
  /** Puts version `id` back; `missing` counts automations it named that were deleted since. */
  restore: (bot: Bot, id: string, writeTools: BotToolServersWrite) => Promise<{ missing: number }>
  removed: (botId: string) => Promise<void>
}

/** The bot's own automations, one-shot waits left out: they delete themselves once they run. */
function botAutomations(all: readonly VersionedAutomation[], botId: string): VersionedAutomation[] {
  return all.filter((automation) => automation.bot?.botId === botId && !automation.once)
}

function automationFields(automation: VersionedAutomation): BotVersionAutomation {
  const { id, name, prompt, rrule, dtstart, timezone, enabled } = automation
  return { id, name, prompt, rrule, dtstart, timezone, enabled }
}

const soulPath = (bot: Bot): string => join(botHomeFolder(bot), 'SOUL.md')

export function createBotVersions(store: BotVersionsStore, deps: BotVersionsDeps): BotVersions {
  const readPart = async (bot: Bot, part: BotVersionPart): Promise<string | null> => {
    switch (part) {
      case 'soul':
        return deps.fs.readText(soulPath(bot))
      case 'tools': {
        // Read as text, not through the credential store: this runs every turn.
        const text = await deps.fs.readText(botToolsPath(botHomeFolder(bot)))
        if (text === null) {
          return '[]'
        }
        const parsed = ToolsFileSchema.safeParse(JSON.parse(text))
        return parsed.success ? JSON.stringify(parsed.data.servers, null, 2) : null
      }
      case 'automations':
        return JSON.stringify(
          botAutomations(deps.automations(), bot.id)
            .map(automationFields)
            .sort((a, b) => a.id.localeCompare(b.id)),
          null,
          2
        )
    }
  }
  const observePart = async (bot: Bot, part: BotVersionPart, by: BotVersionAuthor) => {
    const text = await readPart(bot, part)
    return text === null ? null : store.record(bot.id, part, text, by)
  }
  const observe = async (bot: Bot, by: BotVersionAuthor): Promise<void> => {
    await Promise.all(
      BOT_VERSION_PARTS.map((part) =>
        observePart(bot, part, by).catch((error: unknown) => {
          console.warn('[bots] a version was not saved', bot.id, part, error)
        })
      )
    )
  }
  const restoreAutomations = async (bot: Bot, text: string): Promise<number> => {
    const saved = z.array(BotVersionAutomationSchema).parse(JSON.parse(text))
    const current = new Map(
      botAutomations(deps.automations(), bot.id).map((automation) => [automation.id, automation])
    )
    let missing = 0
    for (const { id, ...fields } of saved) {
      const automation = current.get(id)
      current.delete(id)
      if (!automation) {
        missing += 1
      } else if (
        JSON.stringify(automationFields(automation)) !== JSON.stringify({ id, ...fields })
      ) {
        await deps.updateAutomation(id, fields)
      }
    }
    // Added since: turned off, not deleted, so a restore never loses one.
    for (const automation of current.values()) {
      if (automation.enabled) {
        await deps.updateAutomation(automation.id, { enabled: false })
      }
    }
    return missing
  }
  const write = async (
    bot: Bot,
    version: BotVersion,
    writeTools: BotToolServersWrite
  ): Promise<number> => {
    switch (version.part) {
      case 'soul': {
        const current = await deps.fs.readText(soulPath(bot))
        const written =
          current === null
            ? await deps.fs.writeText(soulPath(bot), version.text, { exclusive: true })
            : await deps.fs.replaceText(soulPath(bot), current, version.text)
        if (!written) {
          throw new Error('SOUL.md changed meanwhile. Try again.')
        }
        return 0
      }
      case 'tools':
        await writeTools(
          botHomeFolder(bot),
          z.array(BotToolServerSchema).parse(JSON.parse(version.text))
        )
        return 0
      case 'automations':
        return restoreAutomations(bot, version.text)
    }
  }
  return {
    observe,
    list: async (bot) => {
      await observe(bot, { kind: 'outside' })
      return store.list(bot.id)
    },
    restore: async (bot, id, writeTools) => {
      const version = (await store.list(bot.id)).find((entry) => entry.id === id)
      if (!version) {
        throw new Error('That version is no longer kept.')
      }
      if (!version.restorable) {
        throw new Error('That version held something secret-looking, so it was saved redacted.')
      }
      // What it replaces is kept first, so the restore can itself be undone.
      await observePart(bot, version.part, { kind: 'outside' })
      const missing = await write(bot, version, writeTools)
      await observePart(bot, version.part, { kind: 'restore', of: id })
      return { missing }
    },
    removed: (botId) => store.removed(botId)
  }
}
