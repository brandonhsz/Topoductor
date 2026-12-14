import type { ReactNode } from 'react'
import { NativeChatHarnessFlowStatus } from './NativeChatHarnessFlowStatus'

/** Harness flow status stacked above the session's own dock content. */
export function HarnessFlowDock({
  sessionId,
  children
}: {
  sessionId: string
  children: ReactNode
}) {
  return (
    <>
      <NativeChatHarnessFlowStatus sessionId={sessionId} />
      {children}
    </>
  )
}
