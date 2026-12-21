import { runProcess } from '@topo/process-host'
import type { SshTarget } from '../../../shared/remote-runtime/ssh/ssh-types'
import { isOpenSshConfigBackedTarget } from './system-ssh-args'
import { findSystemSshForSecurityKey } from './system-ssh-binary'
import type { SystemSshResolvedConfig } from './ssh-control-socket'
import { SYSTEM_SSH_TRANSPORT_EXIT_CODE } from './system-ssh-operation-lifecycle'

const SSH_VERSION_TIMEOUT_MS = 3_000

/** One ssh process tree's questions; only its own success can prove the answers. */
export type AskpassLoginAnswers = {
  askedCounts: Map<string, number>
  unproven: Map<string, string>
  recalled: Set<string>
  epoch: number
}

// Only prompts ssh itself words: it cuts names at these lengths, and a cut name is ambiguous.
const ACCOUNT_PASSWORD_PROMPT = /^([^\s'()@]{1,29})@([^\s'()@]{1,127})'s password: ?$/
const KEY_PASSPHRASE_PROMPT = /^Enter passphrase for key '([^\r\n]{1,99})': ?$/

export function isRememberableAskpassPrompt(prompt: string): boolean {
  if (ACCOUNT_PASSWORD_PROMPT.test(prompt)) {
    return true
  }
  const keyPath = KEY_PASSPHRASE_PROMPT.exec(prompt)?.[1]
  return keyPath !== undefined && Buffer.byteLength(keyPath, 'utf8') < 100
}

/** From 8.5, ssh puts "(user@host)" before server-worded prompts, so a server cannot imitate the two above. */
export function marksServerWordedPrompts(sshVersionOutput: string): boolean {
  const version = /OpenSSH[^\d\s]*_(\d+)\.(\d+)/.exec(sshVersionOutput)
  if (!version) {
    return false
  }
  const major = Number(version[1])
  return major > 8 || (major === 8 && Number(version[2]) >= 5)
}

/** A ProxyCommand may run another ssh, of unknown version, that inherits this askpass. */
export function proxyMayRunAnotherSsh(
  target: Pick<SshTarget, 'proxyCommand' | 'source' | 'configHost' | 'host'>,
  resolvedConfig: Pick<SystemSshResolvedConfig, 'proxyCommand'> | null
): boolean {
  if (!resolvedConfig && isOpenSshConfigBackedTarget(target)) {
    return true
  }
  return [target.proxyCommand, resolvedConfig?.proxyCommand].some((command) => {
    if (!command || /(?:^|[\\/"'])cloudflared(?:\.exe)?["']?\s/i.test(command)) {
      return false
    }
    return /\bssh\b|\.(?:bat|cmd|ps1|sh|py|js|vbs)\b/i.test(command)
  })
}

/** Windows ssh cannot share one connection between commands, so each would ask again. */
export async function mayRememberAskpassAnswers(
  target: Pick<SshTarget, 'proxyCommand' | 'source' | 'configHost' | 'host'>,
  resolvedConfig: Pick<SystemSshResolvedConfig, 'proxyCommand'> | null,
  connectionSshPath: string | null
): Promise<boolean> {
  if (process.platform !== 'win32' || proxyMayRunAnotherSsh(target, resolvedConfig)) {
    return false
  }
  const firstInstalled = { probe: async () => true }
  const sshPath = connectionSshPath ?? (await findSystemSshForSecurityKey(firstInstalled))
  if (!sshPath) {
    return false
  }
  return runProcess({ program: sshPath, args: ['-V'], timeoutMs: SSH_VERSION_TIMEOUT_MS }).then(
    (result) => marksServerWordedPrompts(result.stderr),
    () => false
  )
}

/**
 * Answers of one connection, in memory only, for hosts where every command signs in again.
 * An answer is kept once a login that asked for it exactly once has succeeded: a repeat means it
 * was rejected, or that two hosts share the question.
 */
export class SystemSshAskpassAnswerMemory {
  private proven = new Map<string, string>()
  private epoch = 0

  beginLogin(): AskpassLoginAnswers {
    return {
      askedCounts: new Map(),
      unproven: new Map(),
      recalled: new Set(),
      epoch: this.epoch
    }
  }

  recall(login: AskpassLoginAnswers, prompt: string): string | undefined {
    if (!isRememberableAskpassPrompt(prompt)) {
      return undefined
    }
    const askedCount = (login.askedCounts.get(prompt) ?? 0) + 1
    login.askedCounts.set(prompt, askedCount)
    if (askedCount > 1) {
      login.unproven.delete(prompt)
      this.proven.delete(prompt)
      return undefined
    }
    const answer = this.proven.get(prompt)
    if (answer !== undefined) {
      login.recalled.add(prompt)
    }
    return answer
  }

  noteAnswer(login: AskpassLoginAnswers, prompt: string, answer: string): void {
    if (login.askedCounts.get(prompt) === 1) {
      login.unproven.set(prompt, answer)
    }
  }

  /** ssh exits 255 when it could not sign in; `null` proves nothing either way. */
  finishLogin(login: AskpassLoginAnswers, exitCode: number | null): void {
    if (login.epoch === this.epoch && exitCode !== null) {
      if (exitCode !== SYSTEM_SSH_TRANSPORT_EXIT_CODE) {
        for (const [prompt, answer] of login.unproven) {
          this.proven.set(prompt, answer)
        }
      } else {
        for (const prompt of login.recalled) {
          this.proven.delete(prompt)
        }
      }
    }
    login.unproven.clear()
  }

  forget(): void {
    this.epoch += 1
    this.proven.clear()
  }
}
