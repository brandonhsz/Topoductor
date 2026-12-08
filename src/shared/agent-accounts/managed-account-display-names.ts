export const MANAGED_ACCOUNT_DISPLAY_NAME_MAX_LENGTH = 120

export const MANAGED_ACCOUNT_DISPLAY_NAME_TOO_LONG_MESSAGE = `Account names can be at most ${MANAGED_ACCOUNT_DISPLAY_NAME_MAX_LENGTH} characters.`

/** Blank clears the name; the account then shows its sign-in email. */
export function normalizeManagedAccountDisplayName(
  input: string | null | undefined
): string | null {
  const trimmed = (input ?? '').trim()
  if (!trimmed) {
    return null
  }
  if (trimmed.length > MANAGED_ACCOUNT_DISPLAY_NAME_MAX_LENGTH) {
    throw new Error(MANAGED_ACCOUNT_DISPLAY_NAME_TOO_LONG_MESSAGE)
  }
  return trimmed
}

type OptionalEmailNamedAccount = {
  email: string | null
  displayName?: string | null
}

/** Two-line rows when the provider may omit an email (e.g. Antigravity). */
export function getOptionalEmailAccountPrimaryLabel(
  account: OptionalEmailNamedAccount,
  fallback: string
): string {
  return account.displayName?.trim() || account.email || fallback
}

/** One-line label keeping the sign-in email beside a custom name when both exist. */
export function getOptionalEmailAccountInlineLabel(
  account: OptionalEmailNamedAccount,
  fallback: string
): string {
  const name = account.displayName?.trim()
  if (name) {
    return account.email && name !== account.email ? `${name} (${account.email})` : name
  }
  return account.email || fallback
}
