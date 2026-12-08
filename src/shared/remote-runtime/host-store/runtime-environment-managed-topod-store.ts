import type * as core from './runtime-environment-managed-topod-operations'
import { submitEnvironmentStoreCommand } from './runtime-environment-store-worker-client'

export async function addManagedTopodEnvironment(
  ...args: Parameters<typeof core.addManagedTopodEnvironment>
): Promise<ReturnType<typeof core.addManagedTopodEnvironment>> {
  const reply = await submitEnvironmentStoreCommand({
    operation: 'addManagedTopodEnvironment',
    args
  })
  if (reply.operation !== 'addManagedTopodEnvironment') {
    throw new Error('Unexpected environment store response')
  }
  return reply.value
}

export async function removeManagedTopodEnvironment(
  ...args: Parameters<typeof core.removeManagedTopodEnvironment>
): Promise<ReturnType<typeof core.removeManagedTopodEnvironment>> {
  const reply = await submitEnvironmentStoreCommand({
    operation: 'removeManagedTopodEnvironment',
    args
  })
  if (reply.operation !== 'removeManagedTopodEnvironment') {
    throw new Error('Unexpected environment store response')
  }
  return reply.value
}

export async function refreshManagedTopodPairing(
  ...args: Parameters<typeof core.refreshManagedTopodPairing>
): Promise<ReturnType<typeof core.refreshManagedTopodPairing>> {
  const reply = await submitEnvironmentStoreCommand({
    operation: 'refreshManagedTopodPairing',
    args
  })
  if (reply.operation !== 'refreshManagedTopodPairing') {
    throw new Error('Unexpected environment store response')
  }
  return reply.value
}

export async function moveManagedTopodLocalPort(
  ...args: Parameters<typeof core.moveManagedTopodLocalPort>
): Promise<ReturnType<typeof core.moveManagedTopodLocalPort>> {
  const reply = await submitEnvironmentStoreCommand({
    operation: 'moveManagedTopodLocalPort',
    args
  })
  if (reply.operation !== 'moveManagedTopodLocalPort') {
    throw new Error('Unexpected environment store response')
  }
  return reply.value
}

export async function recordManagedTopodMigration(
  ...args: Parameters<typeof core.recordManagedTopodMigration>
): Promise<ReturnType<typeof core.recordManagedTopodMigration>> {
  const reply = await submitEnvironmentStoreCommand({
    operation: 'recordManagedTopodMigration',
    args
  })
  if (reply.operation !== 'recordManagedTopodMigration') {
    throw new Error('Unexpected environment store response')
  }
  return reply.value
}
