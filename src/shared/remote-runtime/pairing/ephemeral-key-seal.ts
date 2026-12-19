// Sealing to a recipient's Curve25519 key with a fresh key per message, so a carrier (Topo Cloud) can't
// read it. Platform crypto is injected (desktop: Node, phone: Hermes), as the pairing handshake's is.
import type { PairedE2EEPrimitives } from '../e2ee/paired-e2ee-primitives'

export type SealPrimitives = Pick<
  PairedE2EEPrimitives,
  | 'generateKeyPair'
  | 'deriveSharedKey'
  | 'sealLegacyBinary'
  | 'openLegacyBinary'
  | 'encodeBase64'
  | 'decodeBase64'
  | 'publicKeyFromBase64'
>

const KEY_BYTES = 32

export const concatBytes = (...parts: Uint8Array[]): Uint8Array => {
  const out = new Uint8Array(parts.reduce((total, part) => total + part.length, 0))
  let offset = 0
  for (const part of parts) {
    out.set(part, offset)
    offset += part.length
  }
  return out
}

/** `ephemeral public key ‖ box(plaintext)`, base64. */
export function sealToKey(
  primitives: SealPrimitives,
  recipientKey: string,
  plaintext: Uint8Array
): string {
  const ephemeral = primitives.generateKeyPair()
  const sharedKey = primitives.deriveSharedKey(
    ephemeral.secretKey,
    primitives.publicKeyFromBase64(recipientKey)
  )
  return primitives.encodeBase64(
    concatBytes(ephemeral.publicKey, primitives.sealLegacyBinary(plaintext, sharedKey))
  )
}

/** The plaintext, or null for anything this key didn't seal. Throws on input that isn't base64. */
export function openSealedWithKey(
  primitives: SealPrimitives,
  secretKey: Uint8Array,
  sealed: string
): Uint8Array | null {
  const bytes = primitives.decodeBase64(sealed)
  const sharedKey = primitives.deriveSharedKey(secretKey, bytes.subarray(0, KEY_BYTES))
  return primitives.openLegacyBinary(bytes.subarray(KEY_BYTES), sharedKey)
}
