import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto'

/** A random bearer secret; only its hash is ever stored. */
export function newOpaqueToken(prefix: string): string {
  return `${prefix}_${randomBytes(32).toString('base64url')}`
}

export function newRecordId(prefix: string): string {
  return `${prefix}_${randomBytes(16).toString('base64url')}`
}

export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex')
}

export function base64UrlSha256(value: string): string {
  return createHash('sha256').update(value).digest('base64url')
}

function sealingKey(token: string): Buffer {
  return createHash('sha256').update(`topo-cloud-seal\0${token}`).digest()
}

/** AES-256-GCM under a 32-byte key; `context` binds the ciphertext to what it belongs to. */
export function sealWithKey(key: Buffer, secret: string, context = ''): string {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  cipher.setAAD(Buffer.from(context))
  const body = Buffer.concat([cipher.update(secret, 'utf8'), cipher.final()])
  return [iv, cipher.getAuthTag(), body].map((part) => part.toString('base64url')).join('.')
}

export function unsealWithKey(key: Buffer, sealed: string, context = ''): string | null {
  const [iv, tag, body] = sealed.split('.').map((part) => Buffer.from(part, 'base64url'))
  if (!iv || !tag || !body) {
    return null
  }
  try {
    const decipher = createDecipheriv('aes-256-gcm', key, iv)
    decipher.setAAD(Buffer.from(context))
    decipher.setAuthTag(tag)
    return Buffer.concat([decipher.update(body), decipher.final()]).toString('utf8')
  } catch {
    return null
  }
}

/** Encrypts `secret` so only a holder of `token` can read it back. */
export function sealWithToken(token: string, secret: string): string {
  return sealWithKey(sealingKey(token), secret)
}

export function unsealWithToken(token: string, sealed: string): string | null {
  return unsealWithKey(sealingKey(token), sealed)
}
