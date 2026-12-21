// What Topo Cloud carries from one of an account's hosts to another of its devices, sealed to the
// requester's seal key: how it reaches the host over Relay, the host key it pins, and its row there.
import * as z from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import { PAIRING_RELAY_OFFER_FIELDS } from '../remote-runtime/pairing/mobile-relay-pairing-offer'
import {
  openSealedWithKey,
  sealToKey,
  type SealPrimitives
} from '../remote-runtime/pairing/ephemeral-key-seal'

// Canonical padded base64 of 32 bytes.
const Curve25519Key = lazyZodSchema(() =>
  z.string().regex(/^[A-Za-z0-9+/]{42}[AEIMQUYcgkosw048]=$/)
)

export const AccountDeviceOffer = lazyZodSchema(() =>
  z.object({
    v: z.literal(1),
    // Topo Cloud's id for the host: the requester checks the offer came from the host it asked.
    hostMachineId: z.string().min(1).max(128),
    relay: z.object({ ...PAIRING_RELAY_OFFER_FIELDS, inviteExpiresAt: z.number().int() }),
    hostPublicKeyB64: Curve25519Key,
    // The requester's row on the host, which its device key signs in as.
    deviceId: z.string().min(1).max(128)
  })
)
export type AccountDeviceOffer = z.infer<typeof AccountDeviceOffer>

// A phone pairs the way it does from a QR code, unattended: the host's pairing link, Relay invite
// inside, which the phone's own pairing flow takes from there.
export const AccountPhoneOffer = lazyZodSchema(() =>
  z.object({
    v: z.literal(1),
    hostMachineId: z.string().min(1).max(128),
    pairingCode: z
      .string()
      .min(1)
      .max(128 * 1024)
  })
)
export type AccountPhoneOffer = z.infer<typeof AccountPhoneOffer>

export function sealAccountDeviceOffer(
  primitives: SealPrimitives,
  args: { sealKey: string; offer: AccountDeviceOffer | AccountPhoneOffer }
): string {
  return sealToKey(primitives, args.sealKey, new TextEncoder().encode(JSON.stringify(args.offer)))
}

type OpenArgs = { sealSecretKey: Uint8Array; sealed: string; expect: { hostMachineId: string } }

function openAs<T extends { hostMachineId: string }>(
  schema: { safeParse: (value: unknown) => { success: true; data: T } | { success: false } },
  primitives: SealPrimitives,
  args: OpenArgs
): T | null {
  try {
    const plaintext = openSealedWithKey(primitives, args.sealSecretKey, args.sealed)
    if (!plaintext) {
      return null
    }
    const offer = schema.safeParse(JSON.parse(new TextDecoder().decode(plaintext)))
    return offer.success && offer.data.hostMachineId === args.expect.hostMachineId
      ? offer.data
      : null
  } catch {
    return null
  }
}

/** The offer, or null unless this seal key opens it and it names the host it was delivered from. */
export function openAccountDeviceOffer(
  primitives: SealPrimitives,
  args: OpenArgs
): AccountDeviceOffer | null {
  return openAs(AccountDeviceOffer, primitives, args)
}

/** A phone's offer, under the same checks. */
export function openAccountPhoneOffer(
  primitives: SealPrimitives,
  args: OpenArgs
): AccountPhoneOffer | null {
  return openAs(AccountPhoneOffer, primitives, args)
}
