import { ArrowLeft } from 'lucide-react'
import { NativeChatMessageList } from '@/components/native-chat/NativeChatMessageList'
import { useNativeChatLiveSession } from '@/components/native-chat/session/terminal/read/use-native-chat-live-session'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import type { AgentType } from '../../../../../shared/agent-status/contracts/agent-status-types'
import type {
  LinkedThreadRoute,
  LinkedThreadTerminalChat
} from '../../../../../shared/linked-threads/linked-thread-worker'
import {
  LinkedThreadReadOnlyBadge,
  LinkedThreadReadOnlyComposer
} from './LinkedThreadReadOnlyChrome'

/** A worker's chat on a server this desktop is not paired with, streamed read-only through a relay. */
export function LinkedThreadView({
  title,
  route,
  chat,
  isVisible,
  onBack,
  onConnect
}: {
  title: string
  route: LinkedThreadRoute
  chat: LinkedThreadTerminalChat
  isVisible: boolean
  onBack: () => void
  onConnect: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const session = useNativeChatLiveSession({
    // No local pane hosts this agent; the key only isolates this view's transcript state.
    paneKey: `linked-thread:${route.relayEnvironmentId}:${route.originEnvironmentId}:${chat.sessionId}`,
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the origin host reported this agent type for the pane it runs.
    agent: chat.agent as AgentType,
    sessionId: chat.sessionId,
    transcriptPath: chat.transcriptPath,
    linkedThread: route,
    enabled: isVisible
  })
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-background">
      <div className="flex flex-col gap-1.5 border-b border-border px-3 py-2">
        <div className="flex min-w-0 items-center gap-1">
          <Button
            size="xs"
            variant="ghost"
            onClick={onBack}
            aria-label={t('components.linkedThreads.back', 'Back to linked threads')}
          >
            <ArrowLeft />
          </Button>
          <span className="truncate text-sm font-medium text-foreground">{title}</span>
        </div>
        <LinkedThreadReadOnlyBadge originName={route.originName} relayName={route.relayName} />
      </div>
      <div className="flex min-h-0 flex-1 flex-col">
        <NativeChatMessageList
          session={session}
          isVisible={isVisible}
          isWorking={session.status === 'working'}
          expandSignal={false}
        />
      </div>
      <LinkedThreadReadOnlyComposer originName={route.originName} onConnect={onConnect} />
    </div>
  )
}
