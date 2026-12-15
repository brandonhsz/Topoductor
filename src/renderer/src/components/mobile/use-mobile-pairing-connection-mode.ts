import { useState } from 'react'
<<<<<<< HEAD
import { useAppStore } from '@/store'
import { canUseMobileRelay } from '../../../../shared/mobile-relay-availability'
import { useTopoTeamFeatureBlocked } from '@/lib/topo-team-policy'
import { TOPO_CLOUD_TEAM_POLICY_FLAGS } from '../../../../shared/topo-profiles/topo-cloud-team-policy'
=======
import { useAppStoreKey } from '@/store/use-app-store-keys'
import { useOrcaTeamFeatureBlocked } from '@/lib/orca-team-policy'
import { ORCA_CLOUD_TEAM_POLICY_FLAGS } from '../../../../shared/orca-profiles/orca-cloud-team-policy'
>>>>>>> upstream/main
import {
  nextMobilePairingConnectionMode,
  resolveMobilePairingConnectionMode,
  type MobilePairingConnectionMode
} from '../../../../shared/remote-runtime/pairing/mobile-pairing-connection-mode'

/** Resolve persisted mode and sign-in consistently across MobilePage and MobilePane. */
export function useMobilePairingConnectionMode(): [
  MobilePairingConnectionMode,
  React.Dispatch<React.SetStateAction<MobilePairingConnectionMode>>
] {
<<<<<<< HEAD
  const savedConnectionMode = useAppStore((s) => s.settings?.mobilePairingConnectionMode)
  const signedIn = useAppStore((s) => canUseMobileRelay(s.topoProfileAuthStatus))
  const relayBlocked = useTopoTeamFeatureBlocked(TOPO_CLOUD_TEAM_POLICY_FLAGS.mobileRelay)
=======
  const savedConnectionMode = useAppStoreKey(
    'settings',
    (settings) => settings?.mobilePairingConnectionMode
  )
  const signedIn = useAppStoreKey(
    'orcaProfileAuthStatus',
    (orcaProfileAuthStatus) => orcaProfileAuthStatus?.state === 'connected'
  )
  const relayBlocked = useOrcaTeamFeatureBlocked(ORCA_CLOUD_TEAM_POLICY_FLAGS.mobileRelay)
>>>>>>> upstream/main
  const [connectionMode, setConnectionMode] = useState<MobilePairingConnectionMode>(() =>
    resolveMobilePairingConnectionMode(savedConnectionMode, { signedIn })
  )
  const [resolvedFrom, setResolvedFrom] = useState({ savedConnectionMode, signedIn })
  if (
    resolvedFrom.savedConnectionMode !== savedConnectionMode ||
    resolvedFrom.signedIn !== signedIn
  ) {
    const previousSaved = resolvedFrom.savedConnectionMode
    setResolvedFrom({ savedConnectionMode, signedIn })
    setConnectionMode((current) =>
      nextMobilePairingConnectionMode({
        current,
        previousSaved,
        saved: savedConnectionMode,
        signedIn
      })
    )
  }
  return [relayBlocked ? 'local-only' : connectionMode, setConnectionMode]
}
