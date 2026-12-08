/** The host's own Topo account sign-in, which a phone runs on the host it names; spread into the
 *  execution-host routes. Signing in/out needs the same power as running commands on the host. */
export const MOBILE_TOPO_ACCOUNT_RPC_METHODS = [
  'topoAccount.selectOrg',
  'topoAccount.signIn.cancel',
  'topoAccount.signIn.complete',
  'topoAccount.signIn.start',
  'topoAccount.signIn.wait',
  'topoAccount.signOut',
  'topoAccount.status',
  'topoAccount.subscribe',
  'topoAccount.unsubscribe'
] as const
