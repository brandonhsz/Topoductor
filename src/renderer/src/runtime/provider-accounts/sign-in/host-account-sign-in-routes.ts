import type { HostAccountSignInProvider } from '../../../../../shared/agent-accounts/host-account-sign-in-types'
import { HOST_ACCOUNT_SIGN_IN_RUNTIME_CAPABILITY } from '../../../../../shared/remote-runtime/protocol/account-runtime-capabilities'
import { GITHUB_HOST_SIGN_IN_RUNTIME_CAPABILITY } from '../../../../../shared/source-control/runtime/source-control-runtime-capabilities'
import type { RpcMethodName } from '../../../../../shared/rpc-contract/rpc-params-catalog.generated'
import { CODEX_LOGIN_CANCELLED_MESSAGE } from '../../../../../shared/agent-accounts/codex/codex-auth-errors'

export const CANCELLED_MESSAGE: Record<HostAccountSignInProvider, string> = {
  claude: 'Claude sign-in was cancelled.',
  codex: CODEX_LOGIN_CANCELLED_MESSAGE,
  github: 'GitHub sign-in was cancelled.'
}
export const PROVIDER_LABEL: Record<HostAccountSignInProvider, string> = {
  claude: 'Claude',
  codex: 'Codex',
  github: 'GitHub'
}

/** GitHub signs the host's own gh in, outside the managed-account queue. */
/** `submitCode` is null where the host flow never asks for a pasted code. */
type HostSignInMethods = {
  start: RpcMethodName
  wait: RpcMethodName
  submitCode: RpcMethodName | null
  cancel: RpcMethodName
}
type HostSignInRoute = { methods: HostSignInMethods; capability: string; outdated: string }

export const HOST_SIGN_IN_ROUTE: Record<HostAccountSignInProvider, HostSignInRoute> = {
  claude: accountRoute(),
  codex: accountRoute(),
  github: {
    methods: {
      start: 'github.hostSignInStart',
      wait: 'github.hostSignInWait',
      submitCode: null,
      cancel: 'github.hostSignInCancel'
    },
    capability: GITHUB_HOST_SIGN_IN_RUNTIME_CAPABILITY,
    outdated:
      'This server runs an older Topo that cannot sign in to GitHub from here. Update Topo on that server, or run `gh auth login` in a terminal there.'
  }
}

function accountRoute(): HostSignInRoute {
  return {
    methods: {
      start: 'accounts.hostSignInStart',
      wait: 'accounts.hostSignInWait',
      submitCode: 'accounts.hostSignInSubmitCode',
      cancel: 'accounts.hostSignInCancel'
    },
    capability: HOST_ACCOUNT_SIGN_IN_RUNTIME_CAPABILITY,
    outdated:
      'This server runs an older Topo that cannot add accounts from here. Update Topo on that server, or run `topo account add` in a terminal there.'
  }
}
