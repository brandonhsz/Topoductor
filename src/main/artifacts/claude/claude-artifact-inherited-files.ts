import { pluginFrameContentType } from '../../plugins/panels/frame-serving/plugin-frame-content-types'
import type { ClaudeArtifactCapturedFile } from './claude-artifact-queue-journal'

/** Adds the files the store carried over from the previous version, keeping their known metadata. */
export function withInheritedClaudeArtifactFiles(
  files: ClaudeArtifactCapturedFile[],
  inheritedPaths: readonly string[],
  previous: readonly ClaudeArtifactCapturedFile[]
): ClaudeArtifactCapturedFile[] {
  const merged = [...files]
  for (const path of inheritedPaths) {
    if (!merged.some((file) => file.path === path)) {
      merged.push(
        previous.find((file) => file.path === path) ?? {
          path,
          contentType: pluginFrameContentType(path),
          byteSize: 0
        }
      )
    }
  }
  return merged
}
