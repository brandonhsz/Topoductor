// Imported first by topod's entry (esbuild runs it first), before anything reads the layout owner.
import { settleServerLayoutOwnerEnv } from './host-layout-owner'

/** Substituted by the dark builds (config/dark-build-switches.cjs); undeclared elsewhere. */
declare const TOPO_LAYOUT_OWNER: 'window' | 'main' | undefined

// oxlint-disable-next-line unicorn/no-typeof-undefined -- undeclared outside dark builds; a bare read throws.
if (typeof TOPO_LAYOUT_OWNER !== 'undefined' && TOPO_LAYOUT_OWNER === 'main') {
  settleServerLayoutOwnerEnv()
}
