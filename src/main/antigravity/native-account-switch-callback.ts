// What a saved-account selection reports once it wrote agy's login.
export type AntigravityAccountSwitchDetails = {
  /** Native saved account displaced by the write, or null when unsigned/unsaved. */
  displacedNativeAccountId: string | null
  /** Saved selection before this operation. */
  previousSelectedAccountId: string | null
  /** True when agy's native login was written. */
  wroteNative: boolean
}
export type AntigravityAccountSwitchedCallback = (
  previous: string | null,
  details?: AntigravityAccountSwitchDetails
) => void

/** Re-selecting the selected account after drift reports the displaced login, so it is evicted. */
export function reportAntigravitySwitch(
  switched: AntigravityAccountSwitchedCallback | undefined,
  id: string,
  selectedBefore: string | null,
  nativeBefore: string | null | undefined
): void {
  const previousSelected = selectedBefore ?? null
  const previousNative = nativeBefore ?? null
  switched?.(previousSelected === id ? previousNative : previousSelected, {
    displacedNativeAccountId: previousNative,
    previousSelectedAccountId: previousSelected,
    wroteNative: true
  })
}
