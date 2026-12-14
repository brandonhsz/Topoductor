import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { AlertCircle, Loader2 } from 'lucide-react'
import { CLAUDE_AI_SESSION_PARTITION } from '../../../../shared/artifacts/claude-artifacts'
import type { NativeChatClaudeArtifactKind } from '../../../../shared/native-chat/tools/native-chat-claude-artifacts'
import { TOPO_BROWSER_GUEST_WEB_PREFERENCES_ATTRIBUTE } from '../../../../shared/browser/guest-lifecycle/browser-guest-web-preferences'
import { moveFocusToRendererBeforeWebviewDetach } from '@/components/browser-pane/host-guest/webview-registry'
import { useTranslate } from '@/i18n/use-translate'
import { ClaudeArtifactSignInNotice } from './ClaudeArtifactSignInNotice'

const LOAD_TIMEOUT_MS = 20_000
const CLAUDE_AI_LOGIN_URL = 'https://claude.ai/login'

type FrameState = 'loading' | 'ready' | 'failed' | 'needs-sign-in'

/** claude.ai's own sign-in pages, where an artifact lands without a session. */
export function isClaudeAiSignInUrl(value: string): boolean {
  try {
    const url = new URL(value)
    return (
      url.hostname === 'claude.ai' &&
      /^\/(?:login|signin|sign-in|oauth)(?:\/|$)/u.test(url.pathname)
    )
  } catch {
    return false
  }
}

function isClaudeAiPage(value: string): boolean {
  try {
    return new URL(value).hostname === 'claude.ai'
  } catch {
    return false
  }
}

/** claude.ai drawing an artifact in Topo's persistent claude.ai session (desktop only). */
export function ClaudeArtifactViewerFrame({
  url,
  kind,
  onFailedAction
}: {
  url: string
  kind: NativeChatClaudeArtifactKind
  onFailedAction: React.ReactNode
}): React.JSX.Element {
  const t = useTranslate()
  const containerRef = useRef<HTMLDivElement | null>(null)
  const beginSignInRef = useRef<(() => void) | null>(null)
  const [state, setState] = useState<FrameState>('loading')
  // Read when the webview is made; a language change alone does not reload claude.ai.
  const viewerLabel = useEffectEvent(() =>
    t('auto.components.claudeArtifacts.panel.viewer', 'claude.ai artifact')
  )

  useEffect(() => {
    const container = containerRef.current
    if (!container) {
      return
    }
    let timer: ReturnType<typeof setTimeout> | undefined
    let failed = false
    // After the reader signs in, the first claude.ai page past the login brings the artifact back.
    let signingIn = false
    const startTimeout = (): void => {
      clearTimeout(timer)
      timer = setTimeout(() => {
        failed = true
        setState('failed')
      }, LOAD_TIMEOUT_MS)
    }
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: Electron's renderer creates a WebviewTag for the 'webview' tag name.
    const webview = document.createElement('webview') as Electron.WebviewTag
    webview.setAttribute('partition', CLAUDE_AI_SESSION_PARTITION)
    webview.setAttribute('webpreferences', TOPO_BROWSER_GUEST_WEB_PREFERENCES_ATTRIBUTE)
    webview.setAttribute('aria-label', viewerLabel())
    Object.assign(webview.style, { display: 'flex', width: '100%', height: '100%', border: 'none' })
    const onStart = (): void => {
      failed = false
      startTimeout()
    }
    const onStop = (): void => {
      clearTimeout(timer)
      if (!failed) {
        setState((current) => (current === 'needs-sign-in' ? current : 'ready'))
      }
    }
    const onFail = (event: Electron.DidFailLoadEvent): void => {
      if (!event.isMainFrame || event.errorCode === -3) {
        return
      }
      clearTimeout(timer)
      failed = true
      setState('failed')
    }
    const onNavigate = (event: { url: unknown }): void => {
      const next = event.url
      if (typeof next !== 'string') {
        return
      }
      if (isClaudeAiSignInUrl(next)) {
        if (!signingIn) {
          setState('needs-sign-in')
        }
        return
      }
      if (signingIn && isClaudeAiPage(next) && next !== url) {
        signingIn = false
        webview.setAttribute('src', url)
      }
    }
    webview.addEventListener('did-start-loading', onStart)
    webview.addEventListener('did-stop-loading', onStop)
    webview.addEventListener('did-fail-load', onFail)
    webview.addEventListener('did-navigate', onNavigate)
    webview.addEventListener('did-navigate-in-page', onNavigate)
    container.appendChild(webview)
    webview.setAttribute('src', url)
    beginSignInRef.current = () => {
      signingIn = true
      webview.setAttribute('src', CLAUDE_AI_LOGIN_URL)
    }
    setState('loading')
    startTimeout()
    return () => {
      clearTimeout(timer)
      webview.removeEventListener('did-start-loading', onStart)
      webview.removeEventListener('did-stop-loading', onStop)
      webview.removeEventListener('did-fail-load', onFail)
      webview.removeEventListener('did-navigate', onNavigate)
      webview.removeEventListener('did-navigate-in-page', onNavigate)
      moveFocusToRendererBeforeWebviewDetach(webview)
      webview.remove()
      beginSignInRef.current = null
    }
  }, [url])

  const signIn = (): void => {
    setState('loading')
    beginSignInRef.current?.()
  }

  return (
    <div className="relative flex min-h-0 flex-1 overflow-hidden bg-background">
      <div ref={containerRef} className="flex min-h-0 flex-1" />
      {state === 'loading' ? (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-background">
          <Loader2 className="size-5 animate-spin text-muted-foreground" />
        </div>
      ) : null}
      {state === 'needs-sign-in' ? (
        <div className="absolute inset-0">
          <ClaudeArtifactSignInNotice kind={kind} onSignIn={signIn} />
        </div>
      ) : null}
      {state === 'failed' ? (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-background px-6 text-center">
          <AlertCircle aria-hidden className="size-6 text-muted-foreground" />
          <p className="text-sm font-medium text-foreground">
            {t('auto.components.claudeArtifacts.panel.loadFailed', 'claude.ai did not load')}
          </p>
          {onFailedAction}
        </div>
      ) : null}
    </div>
  )
}
