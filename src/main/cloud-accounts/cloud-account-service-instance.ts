import os from 'node:os'
import path from 'node:path'
import { getProfileUserDataPath } from '../topo-profiles/profile-storage-paths'
import { CloudAccountService } from './cloud-account-service'
import { CloudAccountStateStore } from './cloud-account-state-store'
import {
  createKeychainCloudTokenVault,
  createSealedFileCloudTokenVault
} from './cloud-account-token-vault'

let instance: CloudAccountService | null = null

export function getCloudAccountService(): CloudAccountService {
  if (!instance) {
    const userData = getProfileUserDataPath()
    instance = new CloudAccountService({
      store: new CloudAccountStateStore(path.join(userData, 'cloud-accounts.json')),
      vault:
        process.platform === 'darwin'
          ? createKeychainCloudTokenVault()
          : createSealedFileCloudTokenVault(path.join(userData, 'cloud-account-tokens.json')),
      fetchFn: (url, init) => fetch(url, init),
      homeDir: os.homedir()
    })
  }
  return instance
}
