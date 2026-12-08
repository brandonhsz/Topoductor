import { useAppStore } from '@/store'
import { Sheet, SheetContent, SheetTitle } from '@/components/ui/sheet'
import { useTranslate } from '@/i18n/use-translate'
import { ClaudeArtifactPanel } from './ClaudeArtifactPanel'

/** A panel opened outside a chat (a terminal notice, the catalog) covers the app's right edge. */
export function ClaudeArtifactOverlayHost(): React.JSX.Element | null {
  const t = useTranslate()
  const panel = useAppStore((state) =>
    state.claudeArtifactPanel.recordId !== null && !state.claudeArtifactPanel.origin?.hostKey
      ? state.claudeArtifactPanel
      : null
  )
  if (!panel?.recordId) {
    return null
  }
  const close = (): void => useAppStore.getState().closeClaudeArtifactPanel()
  return (
    <Sheet open onOpenChange={(open) => (open ? undefined : close())}>
      <SheetContent
        side="right"
        showCloseButton={false}
        className="w-full sm:max-w-[min(960px,90vw)]"
        aria-describedby={undefined}
      >
        <SheetTitle className="sr-only">
          {t('auto.components.claudeArtifacts.panel.viewer', 'claude.ai artifact')}
        </SheetTitle>
        <ClaudeArtifactPanel
          recordId={panel.recordId}
          versionId={panel.versionId}
          origin={panel.origin}
          layout="side"
          onClose={close}
        />
      </SheetContent>
    </Sheet>
  )
}
