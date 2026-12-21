import {
  MANAGED_HOOK_TIMEOUT_SECONDS,
  type HookCommandConfig
} from '../../agent-hooks/installation/configuration/hook-config-schema'
import { POSIX_HOOK_ASYNC_FLAG } from '../../agent-hooks/installation/commands/posix-hook-command'

/** A managed PermissionRequest entry the user made async prints `{}` first, never waits for an
 *  answer, and keeps the shared timeout. POSIX commands carry a flag; a waiting Windows entry
 *  falls back to the .cmd launcher, which never asks for an answer. */
export function withClaudeAsyncPermissionRequest(
  eventName: string,
  hook: HookCommandConfig,
  /** The .cmd launcher's entry; null when commands are POSIX. */
  windowsLauncher: (() => HookCommandConfig) | null
): HookCommandConfig {
  if (eventName !== 'PermissionRequest' || hook.async !== true) {
    return hook
  }
  if (!windowsLauncher) {
    return asyncForm(hook)
  }
  return (hook.timeout ?? 0) > MANAGED_HOOK_TIMEOUT_SECONDS
    ? { ...windowsLauncher(), async: true }
    : hook
}

/** The installed forms an event may take; async ones are appended so an index still names its launcher. */
export function claudeManagedHookForms(
  eventName: string,
  forms: HookCommandConfig[]
): HookCommandConfig[] {
  return eventName === 'PermissionRequest' ? [...forms, ...forms.map(asyncForm)] : forms
}

function asyncForm(hook: HookCommandConfig): HookCommandConfig {
  return {
    ...hook,
    command: `${POSIX_HOOK_ASYNC_FLAG}${hook.command}`,
    timeout: MANAGED_HOOK_TIMEOUT_SECONDS
  }
}
