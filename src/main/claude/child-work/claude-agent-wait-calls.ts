import { BoundedMap } from '../../../shared/collections/bounded-map'
import {
  TOPO_ORCHESTRATION_WAIT_COMMAND,
  TOPO_ORCHESTRATION_WORKER_START_COMMAND,
  runsTopoOrchestrationWait
} from '../../../shared/cli/topo-cli-invocations'
import { isTopoWorkerStartTool } from '../background-tasks/claude-background-task-row-writer'
import {
  claudeRecord,
  claudeToolUses,
  readClaudeMessageEnvelope
} from '../structured/journal/claude-structured-item-translation'

/** Bash calls for `topo orchestration check --wait` or `worker-start`, by tool_use_id, until their task starts. */
export class ClaudeAgentWaitCalls {
  // A foreground call never starts a task (or is moved to the background later), so bound what waits for one.
  private readonly pending = new BoundedMap<string, string>({ maxEntries: 256 })

  observe(message: Record<string, unknown>): void {
    const envelope = readClaudeMessageEnvelope(message)
    for (const tool of envelope ? claudeToolUses(envelope) : []) {
      if (runsTopoOrchestrationWait(claudeRecord(tool.input)?.command)) {
        this.pending.set(tool.id, TOPO_ORCHESTRATION_WAIT_COMMAND)
      } else if (isTopoWorkerStartTool(tool.name, tool.input)) {
        this.pending.set(tool.id, TOPO_ORCHESTRATION_WORKER_START_COMMAND)
      }
    }
  }

  take(toolUseId: string | undefined): string | undefined {
    const command = toolUseId === undefined ? undefined : this.pending.get(toolUseId)
    if (command !== undefined) {
      this.pending.delete(toolUseId!)
    }
    return command
  }

  clear(): void {
    this.pending.clear()
  }
}
