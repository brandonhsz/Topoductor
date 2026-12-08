import type { AntigravityAccountRenameResult } from '../../../../../shared/antigravity-account-types'
import { AntigravityAccountRenameParams } from '../../../../../shared/rpc-contract/antigravity-accounts-params'
import { getAntigravityAccountService } from '../../../../antigravity/native-account-host'
import {
  resolveWslDefaultDistro,
  UNRESOLVED_WSL_DEFAULT
} from '../../../../wsl/discovery/wsl-default-distro'
import { defineMethod } from '../../core'

export const antigravityAccountRenameMethod = defineMethod({
  name: 'accounts.antigravityRename',
  permission: 'accounts-admin',
  params: AntigravityAccountRenameParams,
  handler: async ({ target, accountId, displayName }): Promise<AntigravityAccountRenameResult> => {
    const service = await getAntigravityAccountService(target)
    const renamed = await service.renameAccount(accountId, displayName)
    if (target.runtime === 'wsl') {
      const trimmed = target.wslDistro?.trim()
      const resolved =
        trimmed || (await resolveWslDefaultDistro().catch(() => UNRESOLVED_WSL_DEFAULT))
      if (typeof resolved === 'string' && resolved) {
        return { ...renamed, resolvedWslDistro: resolved }
      }
    }
    return renamed
  }
})
