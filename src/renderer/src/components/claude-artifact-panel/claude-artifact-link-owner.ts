import type { RuntimeClientTarget } from '../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import { resolveNativeChatHttpLinkSourceOwner } from '@/components/native-chat/links/actions/native-chat-http-link-source-owner'
import type { HttpLinkSourceOwner } from '@/lib/browser/navigation/http-link-routing'
import type { AppState } from '@/store/types'

/** Where an artifact's links came from: the host holding its record and the workspace it was made in. */
export type ClaudeArtifactLinkSource = { target: RuntimeClientTarget; worktreeId: string | null }

/** The workspace's own host when this window knows it, else the host that holds the record. */
export function claudeArtifactLinkOwner(
  state: AppState,
  source: ClaudeArtifactLinkSource
): HttpLinkSourceOwner {
  const owner = source.worktreeId
    ? resolveNativeChatHttpLinkSourceOwner(state, source.worktreeId)
    : null
  if (owner && owner.kind !== 'unknown') {
    return owner
  }
  return source.target.kind === 'environment'
    ? { kind: 'runtime', runtimeEnvironmentId: source.target.environmentId }
    : { kind: 'local' }
}
