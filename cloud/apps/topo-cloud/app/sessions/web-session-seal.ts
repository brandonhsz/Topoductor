// The browser's half of a sealed web-session offer: only the tab that asked can read it, never the cloud.
const SEAL_SALT = 'topo-cloud-web-session-v1'
const ECDH = { name: 'ECDH', namedCurve: 'P-256' } as const

export type OpenedOffer = { webClientUrl: string; expiresAt: number }

type SealedOffer = { v: 1; epk: string; iv: string; ct: string }

function toBase64Url(bytes: Uint8Array): string {
  let binary = ''
  for (const byte of bytes) {
    binary += String.fromCharCode(byte)
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function fromBase64Url(value: string): Uint8Array<ArrayBuffer> {
  const padded = value.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (value.length % 4)) % 4)
  const binary = atob(padded)
  const bytes = new Uint8Array(new ArrayBuffer(binary.length))
  for (let index = 0; index < binary.length; index++) {
    bytes[index] = binary.charCodeAt(index)
  }
  return bytes
}

/** A keypair whose private half never leaves this tab. */
export async function createBrowserKey(
  subtle: SubtleCrypto = globalThis.crypto.subtle
): Promise<{ privateKey: CryptoKey; publicKey: string }> {
  const pair = await subtle.generateKey(ECDH, false, ['deriveBits'])
  const raw = new Uint8Array(await subtle.exportKey('raw', pair.publicKey))
  return { privateKey: pair.privateKey, publicKey: toBase64Url(raw) }
}

function parseSealed(sealedOffer: string): SealedOffer {
  const value: unknown = JSON.parse(sealedOffer)
  if (
    typeof value !== 'object' ||
    value === null ||
    (value as SealedOffer).v !== 1 ||
    typeof (value as SealedOffer).epk !== 'string' ||
    typeof (value as SealedOffer).iv !== 'string' ||
    typeof (value as SealedOffer).ct !== 'string'
  ) {
    throw new Error('sealed_offer_invalid')
  }
  return value as SealedOffer
}

export async function openSealedOffer(
  sealedOffer: string,
  privateKey: CryptoKey,
  commandId: string,
  subtle: SubtleCrypto = globalThis.crypto.subtle
): Promise<OpenedOffer> {
  const sealed = parseSealed(sealedOffer)
  const hostKey = await subtle.importKey('raw', fromBase64Url(sealed.epk), ECDH, false, [])
  const shared = await subtle.deriveBits({ name: 'ECDH', public: hostKey }, privateKey, 256)
  const ikm = await subtle.importKey('raw', shared, 'HKDF', false, ['deriveKey'])
  const encoder = new TextEncoder()
  const key = await subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: encoder.encode(SEAL_SALT), info: encoder.encode(commandId) },
    ikm,
    { name: 'AES-GCM', length: 256 },
    false,
    ['decrypt']
  )
  const plain = await subtle.decrypt(
    { name: 'AES-GCM', iv: fromBase64Url(sealed.iv) },
    key,
    fromBase64Url(sealed.ct)
  )
  const offer: unknown = JSON.parse(new TextDecoder().decode(plain))
  const { webClientUrl, expiresAt } = offer as Partial<OpenedOffer>
  if (typeof webClientUrl !== 'string' || !/^https?:\/\//.test(webClientUrl) || typeof expiresAt !== 'number') {
    throw new Error('sealed_offer_invalid')
  }
  return { webClientUrl, expiresAt }
}
