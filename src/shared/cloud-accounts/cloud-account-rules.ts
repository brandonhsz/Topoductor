import type { CloudRule } from './cloud-account-types'

export type CloudProjectSignals = {
  /** Absolute folder of the project, `/`-separated. */
  path: string
  /** Normalized remotes, e.g. `github.com/avena-io/panel`. */
  remotes: readonly string[]
  wranglerAccountIds: readonly string[]
}

/** `git@github.com:o/r.git`, `https://u@github.com/o/r` and `ssh://git@host:22/o/r` → `host/o/r`. */
export function normalizeGitRemote(url: string): string {
  let value = url.trim()
  const scp = /^[^@/\s]+@([^:/\s]+):(?!\d+\/)(.+)$/.exec(value)
  if (scp) {
    value = `${scp[1]}/${scp[2]}`
  } else {
    value = value.replace(/^[a-z+]+:\/\//i, '').replace(/^[^@/]+@/, '')
    value = value.replace(/^([^/:]+):\d+\//, '$1/')
  }
  return value
    .replace(/\.git\/?$/, '')
    .replace(/\/+$/, '')
    .toLowerCase()
}

export function expandHomePattern(pattern: string, homeDir: string): string {
  const trimmed = pattern.trim().replace(/\\/g, '/')
  if (trimmed === '~') {
    return homeDir.replace(/\\/g, '/')
  }
  return trimmed.startsWith('~/') ? `${homeDir.replace(/\\/g, '/')}${trimmed.slice(1)}` : trimmed
}

function escapeRegex(text: string): string {
  return text.replace(/[.+^${}()|[\]\\]/g, '\\$&')
}

/** `**` crosses folders, `*` and `?` stay within one; a trailing `/**` also matches the folder itself. */
export function globToRegExp(glob: string, caseInsensitive = false): RegExp {
  let source = ''
  for (let index = 0; index < glob.length; index += 1) {
    const char = glob[index]
    if (char === '*') {
      if (glob[index + 1] === '*') {
        index += 1
        if (source.endsWith('/') && index === glob.length - 1) {
          source = `${source.slice(0, -1)}(?:/.*)?`
        } else {
          source += '.*'
        }
      } else {
        source += '[^/]*'
      }
    } else if (char === '?') {
      source += '[^/]'
    } else {
      source += escapeRegex(char)
    }
  }
  return new RegExp(`^${source}$`, caseInsensitive ? 'i' : '')
}

export function cloudRuleMatches(
  rule: CloudRule,
  signals: CloudProjectSignals,
  homeDir: string
): boolean {
  switch (rule.kind) {
    case 'folder':
      return globToRegExp(expandHomePattern(rule.pattern, homeDir)).test(
        signals.path.replace(/\\/g, '/').replace(/\/+$/, '')
      )
    case 'git-remote': {
      const pattern = globToRegExp(normalizeGitRemote(rule.pattern), true)
      return signals.remotes.some((remote) => pattern.test(remote))
    }
    case 'wrangler-account':
      return signals.wranglerAccountIds.includes(rule.pattern.trim())
  }
}

/** An exact account id beats any glob; among globs, more literal characters win. */
export function cloudRuleSpecificity(rule: CloudRule): number {
  if (rule.kind === 'wrangler-account') {
    return 100_000
  }
  return rule.pattern.replace(/[*?]/g, '').length
}

export function pickCloudRule(
  rules: readonly CloudRule[],
  signals: CloudProjectSignals,
  homeDir: string
): CloudRule | null {
  let best: CloudRule | null = null
  let bestScore = -1
  for (const rule of rules) {
    if (!cloudRuleMatches(rule, signals, homeDir)) {
      continue
    }
    const score = cloudRuleSpecificity(rule)
    if (score > bestScore) {
      best = rule
      bestScore = score
    }
  }
  return best
}
