import type {
  TopoCloudCapabilities,
  TopoCloudOrgSummary,
  TopoProfileCloudSummary
} from '../../../shared/topo-profiles/topo-profiles'

export type TopoCloudSessionExchangeResponse = {
  accessToken: string
  refreshToken: string
  expiresAt: number
  cloud: TopoProfileCloudSummary
  organizations?: TopoCloudOrgSummary[]
  capabilities: TopoCloudCapabilities
  /** From a refresh that sent this install's machine id, on an auth service that issues it. */
  wakeToken?: TopoCloudWakeToken
  /** This computer's key as the request told it. */
  computerKey?: string
}

/** Opens the invite wake socket only; refused as any other token. */
export type TopoCloudWakeToken = { token: string; expiresAt: number }
