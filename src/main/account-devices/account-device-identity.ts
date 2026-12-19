// This device's keys toward the other devices of its Topo account: an Ed25519 key it signs in to their
// hosts with, and a Curve25519 key their offers are sealed to. Kept per profile, so a new install
// (or another profile) is a new device the account's hosts admit again.
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import nacl from 'tweetnacl'
import { z } from 'zod'
import { lazyZodSchema } from '../../shared/schema/lazy-zod-schema'
import { NODE_PAIRED_E2EE_PRIMITIVES } from '../../shared/remote-runtime/e2ee/node/paired-e2ee-node-primitives'
import { writeSecureFileAsync } from '../../shared/secure-storage/secure-file-async-write'
import { isMissingFileError } from '../runtime/rpc/server/pairing/device-registry-corruption'

export const ACCOUNT_DEVICE_IDENTITY_FILENAME = 'account-device-identity.json'

const IdentityFile = lazyZodSchema(() => {
  const keyPair = z.object({ publicKeyB64: z.string().min(1), secretKeyB64: z.string().min(1) })
  return z.object({ v: z.literal(1), deviceKey: keyPair, sealKey: keyPair })
})

export type AccountDeviceIdentity = {
  devicePublicKey: string
  sealPublicKey: string
  sealSecretKey: Uint8Array
  sign: (message: Uint8Array) => Promise<Uint8Array>
}

const b64 = (bytes: Uint8Array): string => Buffer.from(bytes).toString('base64')

function identityOf(file: z.infer<typeof IdentityFile>): AccountDeviceIdentity {
  const deviceSecret = Buffer.from(file.deviceKey.secretKeyB64, 'base64')
  return {
    devicePublicKey: file.deviceKey.publicKeyB64,
    sealPublicKey: file.sealKey.publicKeyB64,
    sealSecretKey: Buffer.from(file.sealKey.secretKeyB64, 'base64'),
    sign: async (message) => nacl.sign.detached(message, deviceSecret)
  }
}

let loading = new Map<string, Promise<AccountDeviceIdentity>>()

/** Read once per profile folder; an unreadable file is never overwritten with new keys. */
export function loadOrCreateAccountDeviceIdentity(
  userDataPath: string
): Promise<AccountDeviceIdentity> {
  const existing = loading.get(userDataPath)
  if (existing) {
    return existing
  }
  const loaded = readOrCreate(join(userDataPath, ACCOUNT_DEVICE_IDENTITY_FILENAME))
  loaded.catch(() => loading.delete(userDataPath))
  loading.set(userDataPath, loaded)
  return loaded
}

async function readOrCreate(path: string): Promise<AccountDeviceIdentity> {
  let raw: string | null = null
  try {
    raw = await readFile(path, 'utf8')
  } catch (error) {
    if (!isMissingFileError(error)) {
      throw error
    }
  }
  if (raw !== null) {
    return identityOf(IdentityFile.parse(JSON.parse(raw)))
  }
  const device = nacl.sign.keyPair()
  const seal = NODE_PAIRED_E2EE_PRIMITIVES.generateKeyPair()
  const file: z.infer<typeof IdentityFile> = {
    v: 1,
    deviceKey: { publicKeyB64: b64(device.publicKey), secretKeyB64: b64(device.secretKey) },
    sealKey: { publicKeyB64: b64(seal.publicKey), secretKeyB64: b64(seal.secretKey) }
  }
  await writeSecureFileAsync(path, JSON.stringify(file), { durable: true })
  return identityOf(file)
}

/** Tests only. */
export function resetAccountDeviceIdentityCache(): void {
  loading = new Map<string, Promise<AccountDeviceIdentity>>()
}
