import { describe, expect, it } from 'vitest'
import {
  GITHUB_CLI_UNIX_INSTALL_COMMAND,
  GITHUB_CLI_WINGET_INSTALL_COMMAND,
  isWslPreflightContextKey,
  resolveGitHubCliInstallPlan
} from './github-cli-install-command'

describe('resolveGitHubCliInstallPlan', () => {
  it('uses winget on a native Windows host', () => {
    expect(resolveGitHubCliInstallPlan({ isWindows: true, preflightContextKey: 'host' })).toEqual({
      command: GITHUB_CLI_WINGET_INSTALL_COMMAND,
      target: 'windows'
    })
  })

  it('installs inside WSL when preflight checks a distro', () => {
    for (const key of ['wsl:default', 'wsl:Ubuntu', 'project-1:wsl:Ubuntu']) {
      expect(resolveGitHubCliInstallPlan({ isWindows: true, preflightContextKey: key })).toEqual({
        command: GITHUB_CLI_UNIX_INSTALL_COMMAND,
        shellOverride: 'wsl.exe',
        target: 'wsl'
      })
    }
  })

  it('uses the POSIX script on macOS and Linux regardless of context key', () => {
    expect(resolveGitHubCliInstallPlan({ isWindows: false, preflightContextKey: null })).toEqual({
      command: GITHUB_CLI_UNIX_INSTALL_COMMAND,
      target: 'unix'
    })
  })
})

describe('GITHUB_CLI_UNIX_INSTALL_COMMAND', () => {
  it('keeps the sh -c payload free of nested single quotes', () => {
    const payload = GITHUB_CLI_UNIX_INSTALL_COMMAND.slice("sh -c '".length, -1)
    expect(payload).not.toContain("'")
    expect(GITHUB_CLI_UNIX_INSTALL_COMMAND.endsWith("fi'")).toBe(true)
  })

  it('covers brew, apt, dnf, pacman and zypper', () => {
    for (const manager of [
      'brew install gh',
      'apt-get install -y gh',
      'dnf install',
      'pacman -S',
      'zypper install'
    ]) {
      expect(GITHUB_CLI_UNIX_INSTALL_COMMAND).toContain(manager)
    }
  })
})

describe('isWslPreflightContextKey', () => {
  it('rejects native and local-host keys', () => {
    expect(isWslPreflightContextKey('host')).toBe(false)
    expect(isWslPreflightContextKey('project-1:local-host:win32')).toBe(false)
    expect(isWslPreflightContextKey(null)).toBe(false)
  })
})
