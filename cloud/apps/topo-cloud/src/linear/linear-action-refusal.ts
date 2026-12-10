import type { ConnectorActionResponse } from '@topo-cloud/connector-contract'

export const refuseLinearAction = (refusal: string, message: string): ConnectorActionResponse => ({
  ok: false,
  refusal,
  message
})
