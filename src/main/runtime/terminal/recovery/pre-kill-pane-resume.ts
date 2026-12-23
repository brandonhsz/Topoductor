/** Resume facts a Restart reads before its kill clears the pane's live hook rows. */
import type {
  AgentProviderSessionMetadata,
  SleepingAgentLaunchConfig
} from '../../../../shared/agent-session/lifecycle/agent-session-resume'
import type { AgentStatusIpcPayload } from '../../../../shared/agent-status/contracts/agent-status-ipc-payload'

export type PreKillPaneResumeLaunchConfig = {
  agent: AgentStatusIpcPayload['agentType']
  providerSession: AgentProviderSessionMetadata
  config: SleepingAgentLaunchConfig
}

export type PreKillPaneResume =
  | { refused: true }
  | {
      rows: readonly AgentStatusIpcPayload[]
      launchConfig?: PreKillPaneResumeLaunchConfig
    }
