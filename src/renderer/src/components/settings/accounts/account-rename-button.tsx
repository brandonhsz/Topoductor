import { Pencil } from 'lucide-react'
import type { Translate } from '@/i18n/use-translate'
import { AccountRowActionButton } from './provider-account-list'

// Names never touch the sign-in, so signed-out and busy accounts stay renameable.

export function AccountRenameButton({
  disabled,
  pending,
  onRename,
  t
}: {
  disabled: boolean
  pending: boolean
  onRename: () => void
  t: Translate
}): React.JSX.Element {
  return (
    <AccountRowActionButton
      icon={<Pencil className="size-3.5" />}
      label={t('accounts.rename.action', 'Rename')}
      onClick={(event) => {
        event.stopPropagation()
        onRename()
      }}
      disabled={disabled}
      pending={pending}
    />
  )
}
