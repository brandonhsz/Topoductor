import { toast } from 'sonner'
import type {
  ClaudeArtifactOperation,
  ClaudeArtifactRecord
} from '../../../../shared/artifacts/claude-artifacts'
import type { RuntimeClientTarget } from '../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import { translate } from '@/i18n/i18n'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import { useAppStore } from '@/store'
import {
  claudeArtifactTargetKey,
  useClaudeArtifactChangesSubscription
} from './claude-artifact-changes'
import {
  claudeArtifactFallbackTitle,
  claudeArtifactRecordKind
} from './claude-artifact-presentation'

function announce(record: ClaudeArtifactRecord, target: RuntimeClientTarget): void {
  const title = record.title ?? claudeArtifactFallbackTitle(translate)
  toast(
    translate(
      'auto.components.claudeArtifacts.terminalNotice.published',
      'Claude published “{{title}}”',
      {
        title
      }
    ),
    {
      // A quick republish replaces its own notice instead of stacking another.
      id: `claude-artifact-published:${claudeArtifactTargetKey(target)}:${record.id}`,
      action: {
        label: translate('auto.components.claudeArtifacts.terminalNotice.view', 'View'),
        onClick: () =>
          useAppStore.getState().openClaudeArtifactPanel(record.id, null, {
            target,
            hostKey: null,
            worktreeId: record.origin.worktreeId,
            artifact: {
              artifactUrl: record.artifactUrl,
              title: record.title,
              kind: claudeArtifactRecordKind(record),
              renderMode: record.renderMode
            }
          })
      }
    }
  )
}

/** Tells about artifacts Claude publishes from a terminal, where no chat card shows them. The
 *  app's poller already treats each host's first answer as a baseline, so only news arrives. */
export function ClaudeArtifactTerminalNotices(): null {
  useClaudeArtifactChangesSubscription((page, target) => {
    const published = new Set(
      page.changes
        .filter((change) => change.kind === 'created' || change.kind === 'version-added')
        .map((change) => change.recordId)
    )
    for (const recordId of published) {
      callRuntimeRpc<ClaudeArtifactOperation<ClaudeArtifactRecord>>(
        target,
        'artifacts.claude.get',
        { id: recordId },
        { suppressFeatureInteraction: true }
      ).then(
        (result) => {
          if (result.status === 'ok' && result.value.origin.surface === 'terminal') {
            announce(result.value, target)
          }
        },
        () => {}
      )
    }
  })
  return null
}
