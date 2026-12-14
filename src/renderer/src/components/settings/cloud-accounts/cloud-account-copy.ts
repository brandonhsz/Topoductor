import type { Translate } from '@/i18n/use-translate'
import type {
  CloudAccount,
  CloudProjectSource,
  CloudRuleKind
} from '../../../../../shared/cloud-accounts/cloud-account-types'

export function cloudAccountStatusLabel(account: CloudAccount, t: Translate): string {
  switch (account.status) {
    case 'valid':
      return t('settings.cloudAccounts.status.valid', 'Valid')
    case 'invalid':
      return t('settings.cloudAccounts.status.invalid', 'Invalid')
    case 'unchecked':
      return t('settings.cloudAccounts.status.unchecked', 'Not checked')
    case 'expiring': {
      const days = account.expiresAt
        ? Math.max(0, Math.ceil((account.expiresAt - Date.now()) / 86_400_000))
        : 0
      return t('settings.cloudAccounts.status.expiring', 'Expires in {{count}} days', {
        count: days,
        defaultValue_one: 'Expires in {{count}} day'
      })
    }
  }
}

export function cloudAccountStatusVariant(
  account: CloudAccount
): 'success' | 'warning' | 'destructive' | 'outline' {
  switch (account.status) {
    case 'valid':
      return 'success'
    case 'expiring':
      return 'warning'
    case 'invalid':
      return 'destructive'
    case 'unchecked':
      return 'outline'
  }
}

export function cloudRuleKindLabel(kind: CloudRuleKind, t: Translate): string {
  switch (kind) {
    case 'folder':
      return t('settings.cloudAccounts.rules.kindFolder', 'Folder')
    case 'git-remote':
      return t('settings.cloudAccounts.rules.kindRemote', 'Git remote')
    case 'wrangler-account':
      return t('settings.cloudAccounts.rules.kindWrangler', 'wrangler account')
  }
}

export function cloudRulePatternPlaceholder(kind: CloudRuleKind): string {
  switch (kind) {
    case 'folder':
      return '~/repos/avena/**'
    case 'git-remote':
      return 'github.com/avena-io/*'
    case 'wrangler-account':
      return '7c1e2f…'
  }
}

export function cloudProjectSourceLabel(source: CloudProjectSource, t: Translate): string {
  switch (source.kind) {
    case 'pinned':
      return t('settings.cloudAccounts.source.pinned', 'Pinned to this project')
    case 'rule':
      return t('settings.cloudAccounts.source.rule', 'By rule · {{kind}} {{pattern}}', {
        kind: cloudRuleKindLabel(source.ruleKind, t),
        pattern: shortRulePattern(source.pattern)
      })
    case 'default':
      return t('settings.cloudAccounts.source.default', 'Default profile')
    case 'none':
      return t('settings.cloudAccounts.source.none', 'No profile yet')
  }
}

// Account ids are 32 hex chars; the full value already appears in the rules table.
function shortRulePattern(pattern: string): string {
  return /^[0-9a-f]{20,}$/i.test(pattern) ? `${pattern.slice(0, 8)}…` : pattern
}
