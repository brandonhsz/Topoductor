import React from 'react'
import { lazyWithRetry } from '@/app-shell/startup/lazy-with-retry'

const SidebarNeedsYouSection = lazyWithRetry(() => import('./SidebarNeedsYouSection'))

export function SidebarNeedsYouSlot(props: {
  botsShown: boolean
  onOpen: () => void
}): React.JSX.Element {
  return (
    <React.Suspense fallback={null}>
      <SidebarNeedsYouSection {...props} />
    </React.Suspense>
  )
}
