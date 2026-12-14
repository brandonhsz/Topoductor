// Host-level "require approval for new devices" switch, kept in userData so headless hosts honor it too.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { writeDurableSecureJsonFile } from '../../../../../shared/secure-storage/secure-file'
import { isRecord } from '../../../../../shared/agent-status/child-work/agent-status-child-work-value-guards'
import type { DeviceApprovalPolicy } from '../../../../../shared/remote-runtime/pairing/device-approval-contract'

export const DEVICE_APPROVAL_POLICY_FILE = 'runtime-device-approval-policy.json'

// Read once per process (sightings consult it per connection); writes refresh the cache.
const cachedPolicies = new Map<string, DeviceApprovalPolicy>()

export function readDeviceApprovalPolicy(userDataPath: string): DeviceApprovalPolicy {
  const cached = cachedPolicies.get(userDataPath)
  if (cached) {
    return cached
  }
  const policy = readDeviceApprovalPolicyFile(userDataPath)
  cachedPolicies.set(userDataPath, policy)
  return policy
}

function readDeviceApprovalPolicyFile(userDataPath: string): DeviceApprovalPolicy {
  try {
    const parsed: unknown = JSON.parse(
      readFileSync(join(userDataPath, DEVICE_APPROVAL_POLICY_FILE), 'utf8')
    )
    return { requireApproval: isRecord(parsed) && parsed.requireApproval === true }
  } catch {
    return { requireApproval: false }
  }
}

export function writeDeviceApprovalPolicy(
  userDataPath: string,
  policy: DeviceApprovalPolicy
): DeviceApprovalPolicy {
  writeDurableSecureJsonFile(join(userDataPath, DEVICE_APPROVAL_POLICY_FILE), {
    requireApproval: policy.requireApproval
  })
  const saved = { requireApproval: policy.requireApproval }
  cachedPolicies.set(userDataPath, saved)
  return saved
}
