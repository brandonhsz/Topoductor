import type { Translate } from '@/i18n/use-translate'
import { BRAIN_GLOBAL_SCOPE, type BrainScope } from '../../../../../shared/brain/brain-types'

/** `repo:github.com/avena/panel` reads as the repo; a workspace scope only lives on this host. */
export function brainScopeLabel(scope: BrainScope, t: Translate): string {
  if (scope === BRAIN_GLOBAL_SCOPE) {
    return t('settings.brain.scope.global', 'Everywhere')
  }
  if (scope.startsWith('repo:')) {
    return scope.slice('repo:'.length)
  }
  return t('settings.brain.scope.workspace', 'One workspace on this host')
}
