// Who this phone is to Topo Cloud's account devices: a machine id made once, the Ed25519 key it
// lists, and the Curve25519 key hosts seal their pairing links to. Kept in the keychain.
import nacl from 'tweetnacl'
import * as z from 'zod'
import { encodeBase64Bytes, decodeBase64Bytes } from '../transport/encryption/base64-byte-codec'
import { base64UrlBytes } from './topo-account-sign-in'
import type { TopoAccountSecretStorage } from './topo-account-session-store'

const IDENTITY_KEY = 'topo.account.device-identity'

export type TopoAccountDeviceIdentity = {
  machineId: string
  devicePublicKey: string
  sealPublicKey: string
  sealSecretKey: Uint8Array
}

const StoredIdentitySchema = z.object({
  v: z.literal(1),
  machineId: z.string().regex(/^[A-Za-z0-9_-]{16,64}$/),
  deviceSeed: z.string(),
  sealSecretKey: z.string()
})
type StoredIdentity = z.infer<typeof StoredIdentitySchema>

function identityOf(stored: StoredIdentity): TopoAccountDeviceIdentity | null {
  const seed = decodeBase64Bytes(stored.deviceSeed)
  const sealSecretKey = decodeBase64Bytes(stored.sealSecretKey)
  if (seed.length !== 32 || sealSecretKey.length !== 32) {
    return null
  }
  return {
    machineId: stored.machineId,
    devicePublicKey: encodeBase64Bytes(nacl.sign.keyPair.fromSeed(seed).publicKey),
    sealPublicKey: encodeBase64Bytes(nacl.box.keyPair.fromSecretKey(sealSecretKey).publicKey),
    sealSecretKey
  }
}

function readStored(raw: string | null): StoredIdentity | null {
  if (!raw) {
    return null
  }
  try {
    const parsed = StoredIdentitySchema.safeParse(JSON.parse(raw))
    return parsed.success ? parsed.data : null
  } catch {
    return null
  }
}

/** The phone's identity, made and saved on first use; every caller shares one read. */
export function createTopoAccountDeviceIdentitySource(deps: {
  storage: TopoAccountSecretStorage
  randomBytes: (length: number) => Uint8Array
}): () => Promise<TopoAccountDeviceIdentity> {
  let pending: Promise<TopoAccountDeviceIdentity> | null = null
  const load = async (): Promise<TopoAccountDeviceIdentity> => {
    const stored = readStored(await deps.storage.read(IDENTITY_KEY))
    const existing = stored ? identityOf(stored) : null
    if (existing) {
      return existing
    }
    const fresh: StoredIdentity = {
      v: 1,
      machineId: base64UrlBytes(deps.randomBytes(24)),
      deviceSeed: encodeBase64Bytes(deps.randomBytes(32)),
      sealSecretKey: encodeBase64Bytes(deps.randomBytes(32))
    }
    await deps.storage.write(IDENTITY_KEY, JSON.stringify(fresh))
    return identityOf(fresh)!
  }
  return () => {
    pending ??= load().catch((error: unknown) => {
      pending = null
      throw error
    })
    return pending
  }
}
