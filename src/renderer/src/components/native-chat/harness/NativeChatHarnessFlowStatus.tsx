import { revealHarnessSession } from '../../harness/harness-session-reveal'
import { NativeChatHarnessProgress } from './NativeChatHarnessProgress'
import { useNativeChatHarnessProgress } from './use-native-chat-harness-progress'

/** The live Harness flow this chat drives, above the composer; nothing when none runs. */
export function NativeChatHarnessFlowStatus({ sessionId }: { sessionId: string }) {
  const harnessFlow = useNativeChatHarnessProgress(sessionId)
  return (
    <NativeChatHarnessProgress
      progress={harnessFlow?.progress ?? null}
      onOpenSession={(session) => void revealHarnessSession(session)}
      onAnswer={(decisionId, choice) => harnessFlow?.answer(decisionId, choice)}
    />
  )
}
