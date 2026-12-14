import type { TopoCloudTeamPolicy } from './topo-cloud-team-policy'

export type TopoCloudCapabilityFlags = Record<string, boolean>

export type TopoCloudCapabilities = {
  flags: TopoCloudCapabilityFlags
  refreshedAt: number
  teamPolicy?: TopoCloudTeamPolicy
  /** The web console's https origin, as auth advertises it (its ticket URLs land there). */
  consoleOrigin?: string
}

/**
 * The Relay one-link rollout, resolved per account by Topo Cloud (permille plus an account
 * allowlist on the server); absent means off.
 */
export const TOPO_CLOUD_RELAY_ONE_LINK_FLAG = 'relay.oneLink'

/** Sharing agents with teammates, resolved per account by Topo Cloud; absent means off. */
export const TOPO_CLOUD_TEAM_SHARING_FLAG = 'bots.teamSharing'

/** Feishu/Lark connector rollout, resolved per account by Topo Cloud allowlist; absent means off. */
export const TOPO_CLOUD_LARK_CONNECTOR_FLAG = 'bots.larkConnector'
