import { join } from 'node:path'
import { prepareTopodSecretStore } from '../host-runtime/topod-host-adapters'

export async function prepareTopodSecretStoreAndMigrate(userDataPath: string): Promise<void> {
  const { getSecretStore } = await import('../../../shared/secure-storage/secret-store')
  const { reportSecretProtectionGap } = await import('../../host/secret-protection-report')
  const { migratePlaintextCredentials, topodCredentialRoot } =
    await import('./topod-plaintext-credential-migration')
  // Keep sealing keys outside disposable TOPO_USER_DATA roots.
  if (await prepareTopodSecretStore(topodCredentialRoot(), userDataPath)) {
    await migratePlaintextCredentials(getSecretStore())
  }
  reportSecretProtectionGap({ dataFile: join(userDataPath, 'topo-data.json') })
}
