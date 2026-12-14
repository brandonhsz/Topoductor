import { renderSourceControlActionCommandTemplate } from '../../../shared/source-control/ai/recipes/source-control-ai-actions'
import type { ResolvedSourceControlAiGenerationParams } from '../../../shared/source-control/ai/source-control-ai-operation-resolution'
import { runGenerationRequest } from '../agent-generation-request'
import { spawnSourceControlAgent } from '../execution/source-control-agent-launch'
import type { CommitMessageGenerationTarget } from '../source-control-text-generation-types'

/** One toolless turn: the librarian's prompt in, the agent's raw answer out. */
export async function generateBrainLibrarianDraft(input: {
  prompt: string
  params: ResolvedSourceControlAiGenerationParams
  target: CommitMessageGenerationTarget
}): Promise<{ ok: true; raw: string } | { ok: false; error: string }> {
  const result = await runGenerationRequest({
    params: input.params,
    prompt: renderSourceControlActionCommandTemplate(
      input.params.commandInputTemplate ?? '{basePrompt}',
      { basePrompt: input.prompt }
    ),
    target: input.target,
    operation: 'brain-librarian',
    spawnAgent: spawnSourceControlAgent
  })
  return result.success ? { ok: true, raw: result.rawOutput } : { ok: false, error: result.error }
}
