// Seals a web session's pairing link to the browser that asked, so Topo Cloud only relays ciphertext.
const HKDF_SALT = new TextEncoder().encode('topo-cloud-web-session-v1')
const P256 = { name: 'ECDH', namedCurve: 'P-256' } as const
const RAW_P256_PUBLIC_KEY_BYTES = 65

export type CloudWebSessionOffer = { webClientUrl: string; expiresAt: number }

export function encodeBase64Url(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString('base64url')
}

function decodeBase64Url(value: string): Uint8Array<ArrayBuffer> {
  return new Uint8Array(Buffer.from(value, 'base64url'))
}

/** The ECDH-P256 + HKDF-SHA256 + AES-GCM box the Topo Cloud sessions page opens with WebCrypto. */
export async function sealCloudWebSessionOffer(
  browserPublicKey: string,
  commandId: string,
  offer: CloudWebSessionOffer
): Promise<string> {
  const { subtle } = globalThis.crypto
  const rawBrowserKey = decodeBase64Url(browserPublicKey)
  if (rawBrowserKey.length !== RAW_P256_PUBLIC_KEY_BYTES || rawBrowserKey[0] !== 4) {
    throw new Error('invalid_browser_public_key')
  }
  const browserKey = await subtle.importKey('raw', rawBrowserKey, P256, false, [])
  const ephemeral = await subtle.generateKey(P256, true, ['deriveBits'])
  const shared = await subtle.deriveBits(
    { name: 'ECDH', public: browserKey },
    ephemeral.privateKey,
    256
  )
  const hkdfKey = await subtle.importKey('raw', shared, 'HKDF', false, ['deriveKey'])
  const aesKey = await subtle.deriveKey(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: HKDF_SALT,
      info: new TextEncoder().encode(commandId)
    },
    hkdfKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt']
  )
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12))
  const ciphertext = await subtle.encrypt(
    { name: 'AES-GCM', iv },
    aesKey,
    new TextEncoder().encode(JSON.stringify(offer))
  )
  const epk = new Uint8Array(await subtle.exportKey('raw', ephemeral.publicKey))
  return JSON.stringify({
    v: 1,
    epk: encodeBase64Url(epk),
    iv: encodeBase64Url(iv),
    ct: encodeBase64Url(new Uint8Array(ciphertext))
  })
}
