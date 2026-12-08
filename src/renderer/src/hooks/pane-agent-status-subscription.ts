import { useAppStore } from '@/store'

/** Calls `onChange` whenever this pane's agent status entry is replaced. */
export function subscribePaneAgentStatus(paneKey: string, onChange: () => void): () => void {
  return useAppStore.subscribe((state, previous) => {
    if (state.agentStatusByPaneKey[paneKey] !== previous.agentStatusByPaneKey[paneKey]) {
      onChange()
    }
  })
}
