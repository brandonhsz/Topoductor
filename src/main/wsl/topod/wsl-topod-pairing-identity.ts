import { pairedRuntimeConnectionFromOffer } from '../../../shared/remote-runtime/pairing/paired-runtime-connection'
import { parsePairingCode } from '../../../shared/remote-runtime/pairing/pairing'
import type { PairingOffer } from '../../../shared/remote-runtime/pairing/mobile-relay-pairing-offer'
import type { ServeReadiness } from '../../server/serve-readiness'
import {
  TopodManagedIdentityError,
  topodIdentityRefusal,
  verifyTopodPairingIdentity,
  type TopodTunnelIdentity
} from '../../managed-server/lifecycle/topod-managed-tunnel-identity'
import { tunneledTopodPairingCode } from '../../managed-server/lifecycle/topod-tunneled-pairing'
import { getPreferredPairingOffer } from '../../../shared/remote-runtime/host-catalog/runtime-environments'
import {
  buildWithPairingRepair,
  type ManagedTopodPairingRecovery
} from '../../managed-server/lifecycle/topod-managed-tunnel-pairing-recovery'
import { noteUnansweredWslServer } from './wsl-topod-runtime-choice'
import type { WslTopodLaunch } from './wsl-topod-launch-contract'

/** The managed repair gate a refused enrolled token goes through, for one WSL host. */
export type WslTopodPairingRecovery = Omit<ManagedTopodPairingRecovery, 'ensure'> & {
  environmentId: string
}

/** Reconnect with enrolled token/pinned host key. Repair refusal once through the gate and verify the replacement; startup offers are for enrollment only. */
export async function resolveWslTopodPairing(
  launch: Extract<WslTopodLaunch, { outcome: 'ready' }>,
  localPort: number,
  paired: PairingOffer | null,
  verifyIdentity = verifyWslTopodIdentity,
  recovery?: WslTopodPairingRecovery
): Promise<string> {
  const verified = (offer: PairingOffer | null) =>
    verifyWslTopodPairing(launch, localPort, offer, verifyIdentity)
  // First-time pairing has no enrolled token to repair.
  if (!recovery || !paired) {
    return verified(paired)
  }
  let pairingOffer = ''
  await withWslIdentityWording(launch.distro, () =>
    buildWithPairingRepair(
      {
        ...recovery,
        ensure: async (environment) => {
          pairingOffer = await verified(getPreferredPairingOffer(environment))
        }
      },
      recovery.environmentId,
      async () => {
        pairingOffer = await verified(paired)
      }
    )
  )
  return pairingOffer
}

/** An enrolled WSL host's proven refusal names WSL causes and fixes (#49180); a guess stays as it was. */
async function withWslIdentityWording(distro: string, run: () => Promise<unknown>): Promise<void> {
  try {
    await run()
  } catch (error) {
    const proven =
      error instanceof TopodManagedIdentityError &&
      (error.sealed || error.kind === 'replaced-server')
    throw proven ? TopodManagedIdentityError.wslHostServer(distro, error) : error
  }
}

async function verifyWslTopodPairing(
  launch: Extract<WslTopodLaunch, { outcome: 'ready' }>,
  localPort: number,
  paired: PairingOffer | null,
  verifyIdentity: typeof verifyWslTopodIdentity
): Promise<string> {
  const pairingOffer = tunneledTopodPairingCode(launch.readiness, localPort, paired)
  const identity = await verifyIdentity(pairingOffer, launch.readiness)
  // A reset, not a restart: the account's key differed before launch and the server serves another.
  if (identity.verdict === 'foreign' && launch.pairedKeyChanged && servesOtherKey(launch, paired)) {
    throw TopodManagedIdentityError.wslHostKeyChanged(launch.distro, identity.detail)
  }
  if (identity.verdict === 'foreign' || identity.verdict === 'unpaired') {
    throw topodIdentityRefusal(launch.port, identity)
  }
  if (identity.verdict === 'unreachable') {
    noteUnansweredWslServer(launch.distro)
    console.warn(
      `[wsl] Topo server in ${launch.distro} did not answer its bridge: ${identity.detail}`
    )
  }
  return pairingOffer
}

/** False only when the server's own startup offer names the paired key; unknown counts as other. */
function servesOtherKey(
  launch: Extract<WslTopodLaunch, { outcome: 'ready' }>,
  paired: PairingOffer | null
): boolean {
  const { pairing } = launch.readiness
  const served = pairing.available ? parsePairingCode(pairing.url)?.publicKeyB64 : undefined
  return !served || served !== paired?.publicKeyB64
}

/** Whether the server behind a WSL bridge is the topod that published `readiness`. */
export async function verifyWslTopodIdentity(
  pairingOffer: string,
  readiness: ServeReadiness
): Promise<TopodTunnelIdentity> {
  const offer = parsePairingCode(pairingOffer)
  return offer
    ? verifyTopodPairingIdentity(pairedRuntimeConnectionFromOffer(offer), {
        runtimeId: readiness.runtimeId || null
      })
    : { verdict: 'foreign', detail: 'The Topo server in WSL published an invalid pairing offer.' }
}
