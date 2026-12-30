import type { ComponentProps } from 'react'
import { TransientToast } from '../components/feedback/TransientToast'
import { useRouteHandoff } from '../navigation/route-handoff'
import { newWorkspaceOverlayHref } from '../new-workspace/new-workspace-overlay-route'
import { SentWorkspaceCards } from '../new-workspace/sent/SentWorkspaceCards'

/** What floats over Home's bars on every tab: workspaces being made, and the toast above them. */
export function HomeBottomNotices({
  bottomInset,
  ...toast
}: ComponentProps<typeof TransientToast>) {
  const router = useRouteHandoff()
  return (
    <SentWorkspaceCards
      bottomInset={bottomInset}
      onOpen={(href) => router.push(href)}
      onEdit={(hostId) => router.push(newWorkspaceOverlayHref([hostId]))}
    >
      {(toastInset) => <TransientToast {...toast} bottomInset={toastInset} />}
    </SentWorkspaceCards>
  )
}
