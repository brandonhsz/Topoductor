import { toast } from 'sonner'
import { useAppStore } from '@/store'
import { translate } from '@/i18n/i18n'
import { launchAgentInNewTabWithOutcome } from '@/lib/agent-session/launch/new-tab/launch-agent-in-new-tab'
import { resolveDefaultAgentForWorktreeNewTab } from '@/lib/agent-session/launch/shortcuts/agent-tab-shortcuts'
import { createNonSecureContextUuid } from '../../../../../shared/identifiers/non-secure-context-uuid'
import type { BrainPage } from '../../../../../shared/brain/brain-types'

/** The prompt an agent gets to file a page in MAGI; MAGI's own Ingest flow asks before saving. */
export function magiPromotionPrompt(page: Pick<BrainPage, 'title' | 'body' | 'tags'>): string {
  return [
    'Guarda esto en MAGI, el cerebro de Avena. Sigue su flujo Ingest (brain_reglas) y muéstrame el contenido antes de guardar.',
    'Quita cualquier dato personal, de clientes o secreto.',
    '',
    `# ${page.title}`,
    '',
    page.body.trim(),
    ...(page.tags.length > 0 ? ['', `Tags: ${page.tags.join(', ')}`] : [])
  ].join('\n')
}

/** Opens a chat in the active workspace with the prompt as a draft, so the owner sends it. */
export async function promoteBrainPageToMagi(page: BrainPage): Promise<void> {
  const worktreeId = useAppStore.getState().activeWorktreeId
  const agent = worktreeId
    ? await resolveDefaultAgentForWorktreeNewTab(useAppStore.getState, worktreeId)
    : null
  if (!worktreeId || !agent) {
    toast.error(
      translate('settings.brain.promoteNeedsWorkspace', 'Open a workspace with an agent first.')
    )
    return
  }
  launchAgentInNewTabWithOutcome({
    requestId: createNonSecureContextUuid(),
    agent,
    worktreeId,
    prompt: magiPromotionPrompt(page),
    promptDelivery: 'draft'
  })
}
