// Imported first by topod's entries (esbuild runs it first); the built Electron main and daemon drop
// the same keys from their banner (config/build-plugins/inherited-topo-identity-banner.ts).
import { dropInheritedTopoIdentityEnv } from './inherited-topo-identity-env'

dropInheritedTopoIdentityEnv()
