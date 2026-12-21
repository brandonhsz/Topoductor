import { relayTokensConfigured } from '../relay/relay-tokens'
// Every capability flag this cloud advertises to the desktop, in one place so each phase flips its own.
// Names match the desktop's readers (src/shared/topo-profiles/*, connector-token-mint.ts). A flag left
// out reads as off; team-policy flags only act when `team_settings` is on, which it is not.
export const CLOUD_CAPABILITY_FLAGS: Readonly<Record<string, boolean>> = {
  // Mints accept and verify the Ed25519 host-key proof (src/connector/connector-host-key-proof.ts).
  'connector.hostKey': true,
  'desktop.bots': true,
  // Signed-in devices link to each other over Relay (src/account-devices).
  'account.devices': true,
  // One host at a time runs a bot that lives on several (src/bot-turns).
  'bots.turns': true,
  // Not served by this cloud yet: artifact sharing, teammate sharing, team admin, billing console,
  // device reporting and self-service account deletion. relay.use follows the relay signing key.
  'relay.use': false,
  'relay.oneLink': false,
  'artifacts.share': false,
  'bots.teamSharing': false,
  team_settings: false,
  billing: false,
  'desktop.deviceReporting': false,
  'account.selfDelete': false
}

export type CloudCapabilities = { flags: Record<string, boolean>; refreshedAt: number }

export function cloudCapabilities(now = Date.now()): CloudCapabilities {
  return {
    flags: { ...CLOUD_CAPABILITY_FLAGS, 'relay.use': relayTokensConfigured() },
    refreshedAt: now
  }
}
