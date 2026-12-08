/** Shift traditionally forces system browser; the inversion setting instead chooses the other destination when system is already default. */
export function resolveModifierRouting(
  modifierHeld: boolean,
  openLinksInApp: boolean,
  modifierInverts: boolean
): { wantsTopo: boolean; wantsSystemBrowser: boolean } {
  if (!modifierHeld) {
    return { wantsTopo: false, wantsSystemBrowser: false }
  }
  if (!modifierInverts) {
    return { wantsTopo: false, wantsSystemBrowser: true }
  }
  return { wantsTopo: !openLinksInApp, wantsSystemBrowser: openLinksInApp }
}
