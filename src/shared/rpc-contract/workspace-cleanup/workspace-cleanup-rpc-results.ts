import type { CodexHistoryDiskUsage } from '../../workspace-cleanup/codex-history-disk-usage'
import type {
  OldTopoChatsDeletion,
  OldTopoChatsPreview
} from '../../workspace-cleanup/old-topo-chats'
import type { TopoChatHistoryDiskUsage } from '../../workspace-cleanup/topo-chat-history-disk-usage'
import type {
  WorkspaceCleanupApplyResult,
  WorkspaceCleanupPreview,
  WorkspaceCleanupReport,
  WorkspaceCleanupRun
} from '../../workspace-cleanup/workspace-cleanup-run'
import type { WorkspaceCleanupScanResult } from '../../workspace-cleanup/workspace-cleanup'

export type WorkspaceCleanupRpcResults = {
  'workspaceCleanup.applyRules': WorkspaceCleanupApplyResult
  'workspaceCleanup.codexHistoryDiskUsage': CodexHistoryDiskUsage
  'workspaceCleanup.deleteOldTopoChats': OldTopoChatsDeletion
  'workspaceCleanup.oldTopoChats': OldTopoChatsPreview | null
  'workspaceCleanup.topoChatHistoryDiskUsage': TopoChatHistoryDiskUsage
  'workspaceCleanup.preview': WorkspaceCleanupPreview
  'workspaceCleanup.releaseCodexHistoryDiskUsage': { released: boolean }
  'workspaceCleanup.report': WorkspaceCleanupReport
  'workspaceCleanup.reportUnsavedEditors': { recorded: boolean }
  'workspaceCleanup.runNow': WorkspaceCleanupRun
  'workspaceCleanup.scan': WorkspaceCleanupScanResult
}
