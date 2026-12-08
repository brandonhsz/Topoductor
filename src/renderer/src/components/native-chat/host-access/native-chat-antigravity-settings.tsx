import { Trans } from 'react-i18next'
import { i18n, translate } from '@/i18n/i18n'
import type { Translate } from '@/i18n/use-translate'
import { openAntigravitySignInSettings } from '@/components/provider-accounts/open-antigravity-sign-in-settings'
import { agentSessionSignInFor } from '../../../../../shared/agent-session/lifecycle/agent-session-sign-in'
import type { RuntimeClientTarget } from '../../../../../shared/runtime-client-target'
import { NativeChatActionButton } from '../composer/controls/NativeChatActionButton'

/** Links Settings' saved sign-in method where the chat itself can't sign agy in (a key, gcloud,
 *  Enterprise's project); where it can, the row's Sign in signs agy in instead. */
export function nativeChatAntigravitySignInContent(
  failureKind: string | undefined,
  agentName: string | undefined,
  signInOffered: boolean,
  t: Translate = translate,
  /** The chat's host; transcript rows leave it out and open this host's Settings. */
  host?: RuntimeClientTarget
): React.JSX.Element | undefined {
  if (
    failureKind !== 'notSignedIn' ||
    signInOffered ||
    agentSessionSignInFor(agentName)?.agent !== 'antigravity'
  ) {
    return undefined
  }
  return (
    <Trans
      i18n={i18n}
      defaults={t(
        'components.native-chat.antigravitySignIn.sentence',
        "Antigravity isn't signed in. Sign in under <settings>Settings → Accounts → Antigravity</settings>. Then send your message again."
      )}
      components={{
        settings: <AntigravitySignInSettingsLink host={host} />
      }}
    />
  )
}

function AntigravitySignInSettingsLink(props: {
  host: RuntimeClientTarget | undefined
  children?: React.ReactNode
}): React.JSX.Element {
  return (
    <NativeChatActionButton
      primary
      href="#accounts-antigravity"
      onClick={() => openAntigravitySignInSettings(props.host)}
    >
      {props.children}
    </NativeChatActionButton>
  )
}
