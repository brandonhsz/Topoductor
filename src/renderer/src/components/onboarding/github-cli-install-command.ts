export const GITHUB_CLI_WINGET_INSTALL_COMMAND =
  'winget install --id GitHub.cli -e --source winget --accept-package-agreements --accept-source-agreements'

const APT_INSTALL_STEPS = [
  '(command -v curl >/dev/null 2>&1 || (sudo apt-get update && sudo apt-get install -y curl))',
  'sudo mkdir -p -m 755 /etc/apt/keyrings',
  'curl -fsSL https://cli.github.com/packages/githubcli-archive-keyring.gpg | sudo tee /etc/apt/keyrings/githubcli-archive-keyring.gpg >/dev/null',
  'sudo chmod go+r /etc/apt/keyrings/githubcli-archive-keyring.gpg',
  'echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/githubcli-archive-keyring.gpg] https://cli.github.com/packages stable main" | sudo tee /etc/apt/sources.list.d/github-cli.list >/dev/null',
  'sudo apt-get update',
  'sudo apt-get install -y gh'
].join(' && ')

// Single-quoted for `sh -c`, so the script itself must never contain a single quote.
const UNIX_INSTALL_SCRIPT = [
  'if command -v brew >/dev/null 2>&1; then brew install gh',
  `elif command -v apt-get >/dev/null 2>&1; then ${APT_INSTALL_STEPS}`,
  'elif command -v dnf >/dev/null 2>&1; then sudo dnf install -y gh',
  'elif command -v pacman >/dev/null 2>&1; then sudo pacman -S --noconfirm github-cli',
  'elif command -v zypper >/dev/null 2>&1; then sudo zypper install -y gh',
  'else echo "No supported package manager found. Install gh from https://cli.github.com"; exit 1; fi'
].join('; ')

// `sh -c` keeps the script POSIX even when the login shell is fish or nushell.
export const GITHUB_CLI_UNIX_INSTALL_COMMAND = `sh -c '${UNIX_INSTALL_SCRIPT}'`

export type GitHubCliInstallPlan = {
  command: string
  /** Forces the setup terminal into WSL when preflight checks gh inside a distro. */
  shellOverride?: string
  target: 'windows' | 'wsl' | 'unix'
}

export function isWslPreflightContextKey(contextKey: string | null | undefined): boolean {
  return Boolean(contextKey && (contextKey.startsWith('wsl:') || contextKey.includes(':wsl:')))
}

/** Install gh where preflight looks for it: the WSL distro, the Windows host, or a POSIX host. */
export function resolveGitHubCliInstallPlan(args: {
  isWindows: boolean
  preflightContextKey: string | null | undefined
}): GitHubCliInstallPlan {
  if (!args.isWindows) {
    return { command: GITHUB_CLI_UNIX_INSTALL_COMMAND, target: 'unix' }
  }
  if (isWslPreflightContextKey(args.preflightContextKey)) {
    return { command: GITHUB_CLI_UNIX_INSTALL_COMMAND, shellOverride: 'wsl.exe', target: 'wsl' }
  }
  return { command: GITHUB_CLI_WINGET_INSTALL_COMMAND, target: 'windows' }
}
