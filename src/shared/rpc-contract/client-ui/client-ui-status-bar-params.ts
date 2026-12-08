import { z } from 'zod'
import { lazyZodSchema } from '../../schema/lazy-zod-schema'

export const StatusBarItem = lazyZodSchema(() =>
  z.enum([
    'claude',
    'codex',
    'gemini',
    'opencode-go',
    'kimi',
    'minimax',
    'grok',
    'cursor',
    'zcode',
    'muse',
    'ssh',
    'resource-usage',
    'ports'
  ])
)

// Older clients still list the removed Antigravity usage item; drop it instead of rejecting their list.
export const StatusBarItems = lazyZodSchema(() =>
  z
    .array(z.union([StatusBarItem, z.literal('antigravity')]))
    .transform((items) =>
      items.filter((item): item is z.infer<typeof StatusBarItem> => item !== 'antigravity')
    )
)
