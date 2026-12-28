import { useAppStore } from '@/store'
import { selectRepoByIdForActiveWorkspace } from '@/store/repos/active-workspace-repository'
import { getRepoIdFromWorktreeId } from '../../../../shared/worktree/id'
import { dictationToneFor } from '../../../../shared/speech/dictation/dictation-tone'
import type { SystemDictationApp } from '../../../../shared/speech/dictation/system-dictation-types'
import type { DictationContext } from '../../../../shared/speech/speech-types'

/** A dictation into another app, which some platforms don't name. */
export type SystemDictationStart = { app: SystemDictationApp | null }

/** The worktree a dictation starts in, with its repo's terms for an engine running in this app. */
export function captureDictationContext(systemApp?: SystemDictationStart): DictationContext {
  const state = useAppStore.getState()
  if (systemApp) {
    return { tone: dictationToneFor(state.settings?.voice?.dictationToneRules, systemApp.app) }
  }
  const worktreeId = state.activeWorktreeId
  if (!worktreeId) {
    return {}
  }
  const repo = selectRepoByIdForActiveWorkspace(state, getRepoIdFromWorktreeId(worktreeId))
  return {
    worktreeId,
    ...(repo?.dictationTerms ? { repoTerms: repo.dictationTerms } : {}),
    ...(repo ? { repoName: repo.displayName } : {})
  }
}
