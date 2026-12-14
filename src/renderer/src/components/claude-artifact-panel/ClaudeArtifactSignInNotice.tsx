import { LogIn } from 'lucide-react'
import type { NativeChatClaudeArtifactKind } from '../../../../shared/native-chat/tools/native-chat-claude-artifacts'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import { Button } from '@/components/ui/button'

function headline(kind: NativeChatClaudeArtifactKind, t: Translate): string {
  switch (kind) {
    case 'design':
      return t(
        'auto.components.claudeArtifacts.signIn.design',
        'Sign in to claude.ai to view this design'
      )
    case 'deck':
      return t(
        'auto.components.claudeArtifacts.signIn.deck',
        'Sign in to claude.ai to view this deck'
      )
    case 'document':
      return t(
        'auto.components.claudeArtifacts.signIn.document',
        'Sign in to claude.ai to view this document'
      )
    case 'page':
      return t(
        'auto.components.claudeArtifacts.signIn.page',
        'Sign in to claude.ai to view this page'
      )
    case 'artifact':
      return t(
        'auto.components.claudeArtifacts.signIn.artifact',
        'Sign in to claude.ai to view this artifact'
      )
  }
}

/** claude.ai asked for a session; signing in happens in the same view, which then returns here. */
export function ClaudeArtifactSignInNotice({
  kind,
  onSignIn
}: {
  kind: NativeChatClaudeArtifactKind
  onSignIn: () => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <div className="flex size-full flex-col items-center justify-center gap-3 bg-background px-6 text-center">
      <LogIn aria-hidden className="size-6 text-muted-foreground" />
      <p className="text-sm font-medium text-foreground">{headline(kind, t)}</p>
      <p className="max-w-sm text-xs text-muted-foreground">
        {t(
          'auto.components.claudeArtifacts.signIn.description',
          'Topo keeps this sign-in for every claude.ai artifact you open here.'
        )}
      </p>
      <Button type="button" size="sm" onClick={onSignIn}>
        {t('auto.components.claudeArtifacts.signIn.action', 'Sign in to claude.ai')}
      </Button>
    </div>
  )
}
