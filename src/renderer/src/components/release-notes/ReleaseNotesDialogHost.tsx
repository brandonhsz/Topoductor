import { Suspense } from 'react'
import { lazyWithRetry as lazy } from '@/app-shell/startup/lazy-with-retry'
import { useReleaseNotesDialogStore } from './release-notes-dialog-store'

const ReleaseNotesDialog = lazy(() => import('./ReleaseNotesDialog'))

/** Hosted with the root background services: the launch check and Settings both open it. */
export function ReleaseNotesDialogHost(): React.JSX.Element | null {
  const open = useReleaseNotesDialogStore((s) => s.notes.length > 0)
  if (!open) {
    return null
  }
  return (
    <Suspense fallback={null}>
      <ReleaseNotesDialog />
    </Suspense>
  )
}
