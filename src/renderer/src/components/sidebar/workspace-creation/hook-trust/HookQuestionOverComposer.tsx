import { ModalBoundary } from '@/app-shell/root-surfaces/app-root-surface-boundaries'
import { lazyWithRetry as lazy } from '@/app-shell/startup/lazy-with-retry'
import { useAppStoreKey } from '@/store/use-app-store-keys'

const TopoYamlTrustDialog = lazy(() => import('./TopoYamlTrustDialog'))

export function HookQuestionOverComposer(): React.JSX.Element | null {
  const open = useAppStoreKey('hookQuestionOverComposer', (question) => question !== null)
  return open ? (
    <ModalBoundary boundaryId="modal.topo-yaml-trust-over-composer" resetKey>
      <TopoYamlTrustDialog />
    </ModalBoundary>
  ) : null
}
