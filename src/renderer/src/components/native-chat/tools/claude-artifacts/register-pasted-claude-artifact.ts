import { useEffect } from 'react'
import type { ClaudeArtifactRecord } from '../../../../../../shared/artifacts/claude-artifacts'
import type { NativeChatClaudeArtifact } from '../../../../../../shared/native-chat/tools/native-chat-claude-artifacts'
import type { RuntimeClientTarget } from '../../../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import {
  claudeArtifactTargetKey,
  useStableClaudeArtifactTarget
} from '../../../claude-artifact-panel/claude-artifact-changes'
import { useNativeChatClaudeArtifactHost } from './native-chat-claude-artifact-host'

// Host + URL pairs this window already sent; a failure forgets its pair so a later draw retries.
const registered = new Set<string>()

export function registerPastedClaudeArtifact(
  target: RuntimeClientTarget,
  url: string,
  worktreeId: string | null
): void {
  const key = `${claudeArtifactTargetKey(target)}\n${url}`
  if (registered.has(key)) {
    return
  }
  registered.add(key)
  callRuntimeRpc<ClaudeArtifactRecord>(
    target,
    'artifacts.claude.registerPasted',
    worktreeId ? { url, worktreeId } : { url },
    { suppressFeatureInteraction: true }
  ).catch(() => {
    registered.delete(key)
  })
}

/** A card for a link the user sent tells its chat's host about the artifact, once per URL. */
export function useRegisterPastedClaudeArtifact(artifact: NativeChatClaudeArtifact): void {
  const host = useNativeChatClaudeArtifactHost()
  const target = useStableClaudeArtifactTarget(host.target)
  const { worktreeId } = host
  const url = artifact.pasted ? artifact.artifactUrl : null
  useEffect(() => {
    if (url) {
      registerPastedClaudeArtifact(target, url, worktreeId)
    }
  }, [target, url, worktreeId])
}
