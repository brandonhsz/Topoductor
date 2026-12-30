import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import type { TopoHooks } from '../../../../shared/workspace-setup/topo-yaml-hook-types'
import { resolveHookCommandSourcePolicy } from '../../../../shared/workspace-setup/hooks/hook-command-source-policy'
import { getSetupTrustContent } from '../../../../shared/workspace-setup/hooks/topo-hook-setup-config'
import type { TopoHookTrustKind } from '../../../../shared/workspace-setup/hooks/topo-hook-trust-entries'
import type { SetupHooksCreateSource } from '../../../../shared/worktree/setup-hooks-create-source'
import {
  checkRuntimeGroupHooks,
  checkRuntimeHooks,
  readRuntimeIssueCommand
} from '@/runtime/repo-hooks/runtime-hooks-client'
import type { AppState } from '@/store/types'
import { findHookRepo } from './hook-owner-resolution'
import { RUN_ANY, skipHookApproval, type HookTrustApproval } from './hook-script-confirmation'
import { getIssueCommandTrustContent, isUserOwnedIssueCommand } from './issue-command-trust-content'
import { getVmRecipeTrustContent } from './vm-recipe-trust-content'

export async function readHookScriptContentForApproval(args: {
  state: AppState
  repoId: string
  scriptKind: TopoHookTrustKind
  inspectedHostId: ExecutionHostId
  groupId?: string
  createSource?: SetupHooksCreateSource
  preinspectedHooks?: TopoHooks | null
  pairing?: { isCurrent: () => boolean }
}): Promise<
  | { ok: true; scriptContent: string; unreadable?: true }
  | { ok: false; approval: HookTrustApproval }
> {
  try {
    if (args.scriptKind === 'issueCommand') {
      const result = await readRuntimeIssueCommand(args.inspectedHostId, args.repoId, {
        wakeWslDistro: true
      })
      if (args.pairing && !args.pairing.isCurrent()) {
        return { ok: false, approval: skipHookApproval('inspection-failed') }
      }
      if (isUserOwnedIssueCommand(result) || result.source === 'none') {
        return { ok: false, approval: RUN_ANY }
      }
      if (result.status === 'error') {
        return { ok: false, approval: skipHookApproval('inspection-failed') }
      }
      return { ok: true, scriptContent: getIssueCommandTrustContent(result) }
    }
    const repo = findHookRepo(args.state, args.repoId, args.inspectedHostId)
    const localScripts: Partial<Record<TopoHookTrustKind, string>> | undefined =
      repo?.hookSettings?.scripts
    const localScript = localScripts?.[args.scriptKind]?.trim()
    const sourcePolicy = resolveHookCommandSourcePolicy(repo?.hookSettings?.commandSourcePolicy, {
      hasLocalScript: Boolean(localScript)
    })
    if (args.scriptKind !== 'vmRecipe' && sourcePolicy === 'local-only') {
      return { ok: false, approval: RUN_ANY }
    }
    let yamlHooks: TopoHooks | null
    let unreadable = false
    if (args.preinspectedHooks !== undefined) {
      yamlHooks = args.preinspectedHooks
    } else {
      const options =
        args.scriptKind === 'setup' && args.createSource ? { createSource: args.createSource } : {}
      const result = args.groupId
        ? await checkRuntimeGroupHooks(args.inspectedHostId, args.groupId)
        : await checkRuntimeHooks(args.inspectedHostId, args.repoId, options)
      if ((args.pairing && !args.pairing.isCurrent()) || result.status === 'error') {
        return { ok: false, approval: skipHookApproval('inspection-failed') }
      }
      yamlHooks = (result.hooks as TopoHooks | null) ?? null
      unreadable = result.unreadable === true
    }
    const yamlScripts: Partial<Record<TopoHookTrustKind, string>> | undefined = yamlHooks?.scripts
    const scriptContent =
      args.scriptKind === 'setup'
        ? getSetupTrustContent(yamlHooks)
        : args.scriptKind === 'vmRecipe'
          ? getVmRecipeTrustContent(yamlHooks)
          : (yamlScripts?.[args.scriptKind] ?? '').trim()
    return { ok: true, scriptContent, ...(unreadable ? { unreadable: true } : {}) }
  } catch {
    return { ok: false, approval: skipHookApproval('inspection-failed') }
  }
}
