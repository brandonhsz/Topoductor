export function encodeBase64url(bytes: Uint8Array): string {
  let binary = ''
  for (const byte of bytes) { binary += String.fromCharCode(byte) }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

// Canonical form only, so one token has exactly one spelling.
export function decodeBase64url(text: string): Uint8Array | null {
  if (!/^[A-Za-z0-9_-]*$/.test(text)) { return null }
  try {
    const binary = atob(text.replace(/-/g, '+').replace(/_/g, '/'))
    const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0))
    return encodeBase64url(bytes) === text ? bytes : null
  } catch {
    return null
  }
}
