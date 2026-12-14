import { describe, expect, it } from 'vitest'
import { encodeBase64Url, sealCloudWebSessionOffer } from './cloud-web-session-offer-seal'

const P256 = { name: 'ECDH', namedCurve: 'P-256' } as const

// The Topo Cloud sessions page's side of the box, written out from the contract.
async function openSealed(
  privateKey: CryptoKey,
  commandId: string,
  sealed: string
): Promise<unknown> {
  const { subtle } = globalThis.crypto
  const box: { v: number; epk: string; iv: string; ct: string } = JSON.parse(sealed)
  const bytes = (value: string) => new Uint8Array(Buffer.from(value, 'base64url'))
  const hostKey = await subtle.importKey('raw', bytes(box.epk), P256, false, [])
  const shared = await subtle.deriveBits({ name: 'ECDH', public: hostKey }, privateKey, 256)
  const hkdfKey = await subtle.importKey('raw', shared, 'HKDF', false, ['deriveKey'])
  const aesKey = await subtle.deriveKey(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: new TextEncoder().encode('topo-cloud-web-session-v1'),
      info: new TextEncoder().encode(commandId)
    },
    hkdfKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['decrypt']
  )
  const plain = await subtle.decrypt({ name: 'AES-GCM', iv: bytes(box.iv) }, aesKey, bytes(box.ct))
  return JSON.parse(new TextDecoder().decode(plain))
}

async function browserKeys(): Promise<{ privateKey: CryptoKey; publicKey: string }> {
  const pair = await globalThis.crypto.subtle.generateKey(P256, false, ['deriveBits'])
  const raw = new Uint8Array(await globalThis.crypto.subtle.exportKey('raw', pair.publicKey))
  return { privateKey: pair.privateKey, publicKey: encodeBase64Url(raw) }
}

describe('sealCloudWebSessionOffer', () => {
  const offer = {
    webClientUrl: 'https://a.trycloudflare.com/web-index.html#pairing=x',
    expiresAt: 5
  }

  it('opens only for the browser key and command it was sealed to', async () => {
    const browser = await browserKeys()
    const sealed = await sealCloudWebSessionOffer(browser.publicKey, 'cmd-1', offer)
    expect(JSON.parse(sealed)).toMatchObject({ v: 1 })
    expect(sealed).not.toContain('trycloudflare')
    await expect(openSealed(browser.privateKey, 'cmd-1', sealed)).resolves.toEqual(offer)
    await expect(openSealed(browser.privateKey, 'cmd-2', sealed)).rejects.toThrow()
    const other = await browserKeys()
    await expect(openSealed(other.privateKey, 'cmd-1', sealed)).rejects.toThrow()
  })

  it('refuses a key that is not a raw P-256 point', async () => {
    await expect(sealCloudWebSessionOffer('AAAA', 'cmd-1', offer)).rejects.toThrow(
      'invalid_browser_public_key'
    )
  })
})
