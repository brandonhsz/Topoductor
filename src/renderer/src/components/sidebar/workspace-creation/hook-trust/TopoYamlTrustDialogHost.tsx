import { ModalBoundary } from '@/app-shell/root-surfaces/app-root-surface-boundaries'
import { lazyWithRetry as lazy } from '@/app-shell/startup/lazy-with-retry'
import { useAppStore } from '@/store/index'

const TopoYamlTrustDialog = lazy(() => import('./TopoYamlTrustDialog'))

/** Mounted at the app root so trust prompts work from Settings and toasts when the sidebar is unmounted. */
export function TopoYamlTrustDialogHost(): React.JSX.Element | null {
  const open = useAppStore((s) => s.activeModal === 'confirm-topo-yaml-hooks')
  return open ? (
    <ModalBoundary boundaryId="modal.topo-yaml-trust" resetKey>
      <TopoYamlTrustDialog />
    </ModalBoundary>
  ) : null
}
