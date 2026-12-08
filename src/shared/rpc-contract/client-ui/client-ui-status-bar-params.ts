import { z } from 'zod'
import { lazyZodSchema } from '../../schema/lazy-zod-schema'

export const StatusBarItem = lazyZodSchema(() =>
  z.enum([
    'claude',
    'codex',
    'gemini',
    'antigravity',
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

export const StatusBarItems = lazyZodSchema(() => z.array(StatusBarItem))
