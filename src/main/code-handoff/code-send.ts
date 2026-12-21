// Sends a workspace snapshot to another host through its codeHandoff methods, carrying only the
// commits it lacks. The CLI and a bot's copy on its other hosts both send this way.
import { open } from 'node:fs/promises'
import {
  CODE_HANDOFF_CHUNK_BYTES,
  CODE_HANDOFF_METHODS,
  CodeHandoffBegunSchema,
  CodeHandoffReceivedSchema,
  type CodeHandoffReceived
} from '../../shared/code-handoff/code-handoff-contract'
import {
  CodeSnapshotError,
  listSnapshotHistory,
  withSnapshotBundle,
  type WorktreeSnapshot
} from './worktree-snapshot'

const COMMIT_TIMEOUT_MS = 11 * 60_000

/** One call to the receiving host; answers the method's result. */
export type CodeReceiverCall = (
  method: string,
  params: Record<string, unknown>,
  timeoutMs?: number
) => Promise<unknown>

export async function sendSnapshot(
  call: CodeReceiverCall,
  repo: string,
  snapshot: WorktreeSnapshot,
  label: string
): Promise<CodeHandoffReceived & { sentBytes: number }> {
  const { uploadId, known } = CodeHandoffBegunSchema.parse(
    await call(CODE_HANDOFF_METHODS.begin, {
      repo,
      candidates: await listSnapshotHistory(snapshot)
    })
  )
  const sentBytes =
    known === snapshot.commit
      ? 0
      : await withSnapshotBundle(snapshot, known, async (bundle) => {
          await uploadBundle(call, uploadId, bundle)
          return bundle.size
        })
  const received = CodeHandoffReceivedSchema.parse(
    await call(
      CODE_HANDOFF_METHODS.commit,
      { uploadId, commit: snapshot.commit, label },
      COMMIT_TIMEOUT_MS
    )
  )
  return { ...received, sentBytes }
}

async function uploadBundle(
  call: CodeReceiverCall,
  uploadId: string,
  bundle: { path: string; size: number }
): Promise<void> {
  const file = await open(bundle.path, 'r')
  try {
    const buffer = Buffer.alloc(CODE_HANDOFF_CHUNK_BYTES)
    for (let offset = 0; offset < bundle.size;) {
      const { bytesRead } = await file.read(buffer, 0, buffer.length, offset)
      if (bytesRead === 0) {
        throw new CodeSnapshotError('code_changed', 'The code to send changed while it was read.')
      }
      await call(CODE_HANDOFF_METHODS.chunk, {
        uploadId,
        offset,
        contentBase64: buffer.toString('base64', 0, bytesRead)
      })
      offset += bytesRead
    }
  } finally {
    await file.close()
  }
}
