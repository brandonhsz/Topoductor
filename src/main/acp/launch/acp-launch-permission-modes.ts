import type { AgentChatPermissionMode } from '../../../shared/agent-launch/permissions/agent-chat-permission-mode'
import type { AcpLaunchSpec } from './acp-launch-contract'
import type { SessionConfigOption } from '../generated/acp-protocol.generated'
import { acpSelectChoices } from '../options/acp-select-choices'
import { AgentSessionAcquisitionRefusal } from '../../native-chat/agent-session-wire/providers/structured-agent-session-adapter-errors'

/** Some accounts or org policies omit Auto from the session's permission selector. */
export function assertAutoPermissionOffered(
  options: readonly SessionConfigOption[],
  configId: string,
  requested: string,
  agentName: string
): void {
  const selector = options.find((option) => option.id === configId)
  const choices = selector?.type === 'select' ? acpSelectChoices(selector) : []
  if (choices.length > 0 && !choices.some((item) => item.value === requested)) {
    throw new AgentSessionAcquisitionRefusal(
      `${agentName} did not offer ${requested}`,
      'autoPermissionUnavailable'
    )
  }
}

/** The session modes a launch reports as Topo's: a full-access launch holds only that mode. */
export function acpLaunchPermissionModes(
  spec: Pick<AcpLaunchSpec, 'permissionModeConfig'>,
  fullAccess: boolean
): Readonly<Partial<Record<AgentChatPermissionMode, string>>> | undefined {
  const config = spec.permissionModeConfig
  if (!config?.fullAccessAtLaunch) {
    return config?.values
  }
  const { 'full-access': fullAccessMode, ...others } = config.values
  return fullAccess ? { 'full-access': fullAccessMode } : others
}

/** Whether a full-access chat answers the agent's permission requests itself. */
export function acpAnswersRequests(spec: Pick<AcpLaunchSpec, 'permissionModeConfig'>): boolean {
  return !spec.permissionModeConfig || spec.permissionModeConfig.fullAccessAnswersRequests === true
}
